-- =====================================================================
-- FatoraCheck - P1-B-FIX-01: Close direct invoice_files writes & bind run_id
-- File: 0003_p1b_fix01_invoice_files.sql
--
-- Incremental forward migration on top of 0002_xml_check_runs_draft.sql
-- (which was already applied on Staging).
--
-- Changes:
--   1. Drop v7 direct INSERT policy on public.invoice_files and revoke
--      INSERT/UPDATE/DELETE from anon and authenticated; keep SELECT for
--      organization members intact.
--   2. Update public.persist_check_result so the uploaded invoice_files
--      check requires f.run_id = v_run.id (matching the invoice_id link).
-- =====================================================================

-- 1. Close direct client writes on public.invoice_files while preserving
--    the existing v7 SELECT policy ("Members can view invoice files").
drop policy if exists "Owners and accountants can insert invoice files" on public.invoice_files;

revoke insert, update, delete on public.invoice_files from public, anon, authenticated;
grant select on public.invoice_files to authenticated;

-- Minimal table grants required by upload-xml via PostgREST (service_role);
-- all other tables are accessed inside SECURITY DEFINER RPCs without direct grants.
grant select, insert, update, delete on public.invoice_files to service_role;
grant select, update on public.xml_check_runs to service_role;
grant select on public.organization_members to service_role;

-- 2. Enforce f.run_id = v_run.id in persist_check_result when validating
--    the active uploaded invoice_files row for supported results.
create or replace function public.persist_check_result(
    p_organization_id uuid,
    p_actor_user_id uuid,
    p_run_id uuid,
    p_result_status text,
    p_engine_version text,
    p_rule_set_version text,
    p_country_code text,
    p_currency text,
    p_checked_at timestamptz,
    p_summary jsonb,
    p_checks jsonb,
    p_invoice jsonb default null,
    p_report jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_run public.xml_check_runs%rowtype;
    v_invoice_id uuid;
    v_currency text;
    v_rule_set_version_text text;
begin
    if coalesce(auth.role(), '') <> 'service_role'
       and session_user <> 'service_role' then
        raise exception 'NOT_SERVER_ONLY';
    end if;
    if p_organization_id is null or p_actor_user_id is null then
        raise exception 'ORGANIZATION_AND_ACTOR_REQUIRED';
    end if;
    if not exists (
        select 1 from public.organization_members m
        where m.organization_id = p_organization_id
          and m.user_id = p_actor_user_id
          and m.role in ('owner', 'accountant')
    ) then
        raise exception 'FORBIDDEN';
    end if;

    select * into v_run
    from public.xml_check_runs
    where id = p_run_id
      and organization_id = p_organization_id
    for update;

    if not found then
        raise exception 'RUN_NOT_FOUND';
    end if;
    if v_run.run_status = 'completed' then
        -- Idempotent retry: a double submit or network retry with the same
        -- key/result must not create a second invoice, check set, or report.
        if v_run.result_status = p_result_status then
            return;
        end if;
        raise exception 'RUN_ALREADY_FINAL';
    end if;
    if v_run.run_status = 'failed' then
        raise exception 'RUN_ALREADY_FINAL';
    end if;
    if v_run.run_status = 'cleanup_required' then
        raise exception 'RUN_IN_CLEANUP';
    end if;
    if p_result_status not in (
        'passed', 'rejected-total', 'rejected-vat',
        'needs_review', 'unsupported', 'invalid_file'
    ) then
        raise exception 'INVALID_RESULT_STATUS';
    end if;
    if p_engine_version is null or length(trim(p_engine_version)) = 0 then
        raise exception 'ENGINE_VERSION_REQUIRED';
    end if;
    if p_rule_set_version is null or length(trim(p_rule_set_version)) = 0 then
        raise exception 'RULE_SET_VERSION_REQUIRED';
    end if;
    v_rule_set_version_text := trim(p_rule_set_version);
    if v_rule_set_version_text is null or length(v_rule_set_version_text) = 0 then
        raise exception 'RULE_SET_VERSION_REQUIRED';
    end if;
    if p_country_code is not null and p_country_code !~ '^[A-Za-z]{2}$' then
        raise exception 'INVALID_COUNTRY_CODE';
    end if;
    if p_checks is null or jsonb_typeof(p_checks) <> 'array' then
        raise exception 'CHECKS_ARRAY_REQUIRED';
    end if;
    if jsonb_array_length(p_checks) = 0 then
        raise exception 'CHECKS_REQUIRED';
    end if;
    if p_result_status = 'passed'
       and exists (
           select 1
           from jsonb_array_elements(p_checks) as item
           where item->>'result' in ('failed', 'needs_review')
       ) then
        raise exception 'PASSED_RESULT_CONTRADICTS_CHECKS';
    end if;

    -- Never persist a full XML document in summary, checks, or report
    -- payloads. Only the XML declaration is rejected here; normal text and
    -- short field values remain allowed.
    if p_summary is not null and p_summary::text ~ '<\?xml' then
        raise exception 'XML_IN_SUMMARY_FORBIDDEN';
    end if;
    if p_checks::text ~ '<\?xml' then
        raise exception 'XML_IN_CHECKS_FORBIDDEN';
    end if;
    if p_report is not null and p_report::text ~ '<\?xml' then
        raise exception 'XML_IN_REPORT_FORBIDDEN';
    end if;

    -- Currency is required for parsed invoices, but invalid_file/unsupported
    -- runs may legitimately have no detectable currency. The column stays
    -- nullable; the format check only applies when a value exists.
    v_currency := nullif(upper(coalesce(
        p_currency,
        case when p_invoice is not null then p_invoice->>'currency' end
    )), '');
    if v_currency is not null and v_currency !~ '^[A-Z]{3}$' then
        raise exception 'INVALID_CURRENCY_FORMAT';
    end if;
    if p_result_status not in ('unsupported', 'invalid_file') and v_currency is null then
        raise exception 'CURRENCY_REQUIRED_FOR_SUPPORTED_RESULT';
    end if;

    if p_result_status in ('unsupported', 'invalid_file') then
        if p_invoice is not null or p_report is not null then
            raise exception 'NO_INVOICE_OR_REPORT_FOR_REJECTED_FILE';
        end if;
    else
        if p_invoice is null then
            raise exception 'INVOICE_REQUIRED_FOR_SUPPORTED_RESULT';
        end if;
        if v_run.sha256 is null then
            raise exception 'SUPPORTED_RESULT_REQUIRES_SHA256';
        end if;
        if not exists (
            select 1
            from public.invoice_files f
            where f.organization_id = v_run.organization_id
              and f.run_id = v_run.id
              and f.sha256 = v_run.sha256
              and f.deleted_at is null
              and f.upload_status = 'uploaded'
        ) then
            raise exception 'SUPPORTED_RESULT_REQUIRES_UPLOADED_FILE';
        end if;
        if p_invoice->>'invoice_number' is null
           or p_invoice->>'subtotal' is null
           or p_invoice->>'vat_rate' is null
           or p_invoice->>'total' is null then
            raise exception 'INVOICE_FIELDS_REQUIRED';
        end if;
        if p_report is null then
            raise exception 'REPORT_REQUIRED_FOR_SUPPORTED_RESULT';
        end if;
    end if;

    update public.xml_check_runs
    set run_status = 'checking'
    where id = v_run.id and run_status in ('received', 'validating');

    update public.xml_check_runs
    set run_status = 'persisting'
    where id = v_run.id and run_status = 'checking';

    update public.xml_check_runs
    set run_status = 'completed',
        result_status = p_result_status,
        engine_version = p_engine_version,
        rule_set_version = v_rule_set_version_text,
        country_code = upper(coalesce(p_country_code, v_run.country_code)),
        currency = v_currency,
        summary = coalesce(p_summary, '{}'::jsonb),
        checked_at = coalesce(p_checked_at, timezone('utc'::text, now())),
        completed_at = timezone('utc'::text, now()),
        error_code = null
    where id = v_run.id;

    if p_invoice is not null then
        -- p_invoice money fields are decimal strings in major units (e.g.
        -- 115.00) and VAT is a percent (e.g. 15.00). P1-A stores integer
        -- halalas and basis points, so the app layer must convert before
        -- calling this RPC; raw halalas must never reach numeric columns.
        insert into public.invoices (
            organization_id, client_id, invoice_number, subtotal, vat_rate, total,
            processing_status, compliance_status, source, issue_date, currency,
            invoice_type, seller_name, seller_vat, buyer_name, buyer_vat,
            country_code, engine_version, rule_set_version, is_preliminary, run_id
        ) values (
            v_run.organization_id, v_run.client_id, p_invoice->>'invoice_number',
            (p_invoice->>'subtotal')::numeric(12, 2),
            (p_invoice->>'vat_rate')::numeric(5, 2),
            (p_invoice->>'total')::numeric(12, 2),
            'parsed', p_result_status,
            'xml',
            nullif(p_invoice->>'issue_date', '')::date,
            v_currency,
            coalesce(p_invoice->>'invoice_type', '388'),
            p_invoice->>'seller_name', p_invoice->>'seller_vat',
            p_invoice->>'buyer_name', p_invoice->>'buyer_vat',
            upper(coalesce(p_invoice->>'country_code', p_country_code, v_run.country_code)),
            p_engine_version, v_rule_set_version_text, true, v_run.id
        ) returning id into v_invoice_id;

        -- Link the stored object to the invoice. The Storage path itself is
        -- immutable; only this logical reference is added.
        update public.invoice_files
        set invoice_id = v_invoice_id
        where run_id = v_run.id
          and invoice_id is null;
    end if;

    insert into public.invoice_checks (
        organization_id, invoice_id, run_id, code, result, severity,
        details, location, message, rule_set_version_text
    )
    select
        v_run.organization_id,
        v_invoice_id,
        v_run.id,
        coalesce(item->>'code', 'UNKNOWN'),
        coalesce(item->>'result', 'failed'),
        coalesce(item->>'severity', 'error'),
        coalesce(item->'details', '{}'::jsonb),
        coalesce(item->>'location', 'invoice'),
        coalesce(item->>'message', ''),
        v_rule_set_version_text
    from jsonb_array_elements(p_checks) as item;

    if p_report is not null then
        insert into public.reports (
            organization_id, client_id, invoice_id, report_title,
            summary_data, engine_version, metadata, run_id, status,
            is_preliminary, generated_by, rule_set_version_text
        ) values (
            v_run.organization_id, v_run.client_id, v_invoice_id,
            coalesce(p_report->>'title', 'تقرير فحص أولي'),
            coalesce(p_report->'summary', p_summary, '{}'::jsonb),
            p_engine_version, p_report, v_run.id, p_result_status,
            true, p_actor_user_id, v_rule_set_version_text
        );
    end if;

    insert into public.audit_logs (
        organization_id, user_id, action, target_type, target_id, details
    ) values (
        v_run.organization_id, p_actor_user_id, 'xml_check_run.completed',
        'xml_check_run', v_run.id,
        jsonb_build_object(
            'result_status', p_result_status,
            'invoice_id', v_invoice_id,
            'rule_set_version', v_rule_set_version_text
        )
    );
end;
$function$;

revoke all on function public.persist_check_result(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.persist_check_result(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb) to service_role;
