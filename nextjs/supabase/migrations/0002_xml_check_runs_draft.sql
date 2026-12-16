-- =====================================================================
-- FatoraCheck - P1-B XML check runs (DRAFT ONLY - DO NOT APPLY)
-- File: 0002_xml_check_runs_draft.sql
--
-- This file is a design draft. It is not applied, not executed, and does
-- not create any Storage bucket. Supabase Storage and PostgreSQL are NOT
-- one atomic transaction:
--   * Upload may succeed while the SQL transaction fails.
--   * SQL may commit while upload/cleanup fails.
-- Therefore every upload needs a compensating delete and a visible
-- cleanup_required state. A file is never moved between paths.
--
-- Proposed private bucket (NOT created here): invoice-xml-private
-- Fixed object path (never moved):
--   org/{organization_id}/runs/{run_id}/{sha256}.xml
--
-- State separation:
--   run_status:    received, validating, checking, persisting,
--                  completed, failed, cleanup_required
--   result_status: passed, rejected-total, rejected-vat, needs_review,
--                  unsupported, invalid_file
-- result_status may only exist when run_status = completed.
--
-- Manual P0-2 invoices are preserved:
--   source = 'manual', run_id IS NULL, no xml_check_run required.
--   source = 'xml' requires run_id and a completed supported run.
-- This draft never adds NOT NULL to invoices.run_id, so legacy/manual rows
-- keep working exactly as today.
--
-- Rule versions:
--   xml_check_runs.rule_set_version is text and authoritative (e.g. 1.0.0
--   or sa-ubl-2026.1). V7 integer rule_set_version columns remain for legacy
--   compatibility; invoice_checks/reports gain rule_set_version_text for new
--   P1-B rows (backfill plan documented in MANUAL REVIEW).
--
-- Storage is not atomic with SQL: SQL cannot prove an object exists, has the
-- claimed size/MIME, or matches the SHA-256. The upload-xml Edge Function is
-- therefore the sole owner of invoice_files creation/attachment and verifies
-- Storage before calling the server-only persist_check_result RPC.
--
-- No existing V7 RLS policy is dropped by this draft. Only a SELECT policy on
-- the new xml_check_runs table is added, and direct audit writes are revoked
-- (V7 had no audit INSERT policy).
-- =====================================================================

-- =====================================================================
-- PART 0: EXTENSIONS / HELPERS
-- =====================================================================

-- v7 already creates pgcrypto and fn_get_user_org_ids / fn_user_has_role.
-- This draft intentionally does not redefine them.

-- =====================================================================
-- PART 1: xml_check_runs
-- =====================================================================

create table if not exists public.xml_check_runs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    client_id uuid not null,
    idempotency_key text not null check (length(trim(idempotency_key)) between 1 and 200),
    sha256 text check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$'),
    run_status text not null default 'received'
        check (run_status in (
            'received', 'validating', 'checking', 'persisting',
            'completed', 'failed', 'cleanup_required'
        )),
    result_status text
        check (result_status is null or result_status in (
            'passed', 'rejected-total', 'rejected-vat',
            'needs_review', 'unsupported', 'invalid_file'
        )),
    engine_version text not null,
    rule_set_version text not null,
    country_code text not null check (country_code ~ '^[A-Z]{2}$'),
    currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
    summary jsonb not null default '{}'::jsonb,
    error_code text,
    checked_at timestamptz,
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default timezone('utc'::text, now()),
    completed_at timestamptz,
    constraint fk_xml_check_runs_client_org
        foreign key (client_id, organization_id)
        references public.clients(id, organization_id)
        on update cascade
        on delete restrict,
    constraint uq_xml_check_runs_org_idempotency
        unique (organization_id, idempotency_key),
    constraint uq_xml_check_runs_id_org
        unique (id, organization_id),
    constraint chk_xml_check_runs_result_only_when_completed
        check (
            (run_status = 'completed'
                and result_status is not null
                and checked_at is not null
                and completed_at is not null)
            or
            (run_status <> 'completed'
                and result_status is null
                and completed_at is null)
        ),
    constraint chk_xml_check_runs_cleanup_has_error
        check (run_status <> 'cleanup_required' or error_code is not null)
);

create index if not exists idx_xml_check_runs_org_status
    on public.xml_check_runs(organization_id, run_status, created_at desc);
create index if not exists idx_xml_check_runs_client
    on public.xml_check_runs(client_id, created_at desc);
create index if not exists idx_xml_check_runs_sha256
    on public.xml_check_runs(organization_id, sha256);

alter table public.xml_check_runs enable row level security;

-- Read-only for members. Writes happen through SECURITY DEFINER RPCs below.
drop policy if exists "Members can view XML check runs" on public.xml_check_runs;
create policy "Members can view XML check runs"
    on public.xml_check_runs for select
    using (organization_id in (select public.fn_get_user_org_ids()));

revoke insert, update, delete on public.xml_check_runs from anon, authenticated;
grant select on public.xml_check_runs to authenticated;

-- =====================================================================
-- PART 2: invoices (only missing columns + run link)
-- v7 already has: organization_id, client_id, invoice_number, subtotal,
-- vat_rate, total, processing_status, compliance_status, action_required,
-- created_at, updated_at.
--
-- P0-2 manual flow (app/check/page.tsx) inserts without source/run_id. The
-- default below keeps it source='manual' with run_id NULL, so no XML run is
-- required. Only the explicit XML path writes source='xml' + run_id.
-- =====================================================================

alter table public.invoices add column if not exists source text not null default 'manual';
alter table public.invoices add column if not exists issue_date date;
alter table public.invoices add column if not exists currency text;
alter table public.invoices add column if not exists invoice_type text;
alter table public.invoices add column if not exists seller_name text;
alter table public.invoices add column if not exists seller_vat text;
alter table public.invoices add column if not exists buyer_name text;
alter table public.invoices add column if not exists buyer_vat text;
alter table public.invoices add column if not exists country_code text;
alter table public.invoices add column if not exists engine_version text;
alter table public.invoices add column if not exists rule_set_version text;
alter table public.invoices add column if not exists is_preliminary boolean not null default true;
alter table public.invoices add column if not exists run_id uuid;

alter table public.invoices drop constraint if exists chk_invoices_source;
alter table public.invoices add constraint chk_invoices_source
    check (source in ('manual', 'xml')) not valid;

alter table public.invoices drop constraint if exists chk_invoices_currency_format;
alter table public.invoices add constraint chk_invoices_currency_format
    check (currency is null or currency ~ '^[A-Z]{3}$') not valid;

alter table public.invoices drop constraint if exists chk_invoices_country_format;
alter table public.invoices add constraint chk_invoices_country_format
    check (country_code is null or country_code ~ '^[A-Z]{2}$') not valid;

-- v7's compliance_status check does not include needs_review. Drop any check
-- constraint that mentions compliance_status, then add the P1-B set.
do $do$
declare
    v_constraint record;
begin
    for v_constraint in
        select conname
        from pg_constraint
        where conrelid = 'public.invoices'::regclass
          and contype = 'c'
          and pg_get_constraintdef(oid) ilike '%compliance_status%'
    loop
        execute format('alter table public.invoices drop constraint %I', v_constraint.conname);
    end loop;
end
$do$;

alter table public.invoices add constraint chk_invoices_compliance_status
    check (compliance_status in (
        'unchecked', 'passed', 'rejected-vat', 'rejected-total',
        'rejected-xml', 'rejected-rules', 'needs_review'
    )) not valid;

alter table public.invoices drop constraint if exists fk_invoices_run_org;
alter table public.invoices add constraint fk_invoices_run_org
    foreign key (run_id, organization_id)
    references public.xml_check_runs(id, organization_id)
    on update cascade
    on delete restrict
    not valid;

create unique index if not exists uq_invoices_run_id
    on public.invoices(run_id) where run_id is not null;

-- Only two invoice paths are legal:
--   * manual (P0-2): source='manual', run_id NULL, no XML run required.
--   * XML: source='xml', run_id NOT NULL, completed supported run required.
-- Anything else is rejected. Legacy manual rows get source='manual' by the
-- column default and keep working unchanged.
-- P0-B1 compliance mapping rule: for XML invoices compliance_status must equal
-- xml_check_runs.result_status (passed -> passed, rejected-total -> rejected-total,
-- rejected-vat -> rejected-vat, needs_review -> needs_review); unsupported and
-- invalid_file never create an invoice.
create or replace function public.fn_invoices_require_completed_supported_run()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_run public.xml_check_runs%rowtype;
begin
    if new.source = 'manual' then
        if new.run_id is not null then
            raise exception 'MANUAL_INVOICE_MUST_NOT_LINK_RUN';
        end if;
        return new;
    end if;

    if new.source is distinct from 'xml' then
        raise exception 'INVALID_INVOICE_SOURCE';
    end if;

    if new.run_id is null then
        raise exception 'XML_INVOICE_REQUIRES_RUN';
    end if;

    select * into v_run
    from public.xml_check_runs
    where id = new.run_id;

    if not found then
        raise exception 'INVOICE_RUN_NOT_FOUND';
    end if;
    if v_run.organization_id <> new.organization_id or v_run.client_id <> new.client_id then
        raise exception 'INVOICE_RUN_ORG_CLIENT_MISMATCH';
    end if;
    if v_run.run_status <> 'completed' then
        raise exception 'INVOICE_RUN_NOT_COMPLETED';
    end if;
    if new.run_id is not null
       and v_run.result_status in ('unsupported', 'invalid_file') then
        raise exception 'INVOICE_FROM_REJECTED_RUN_NOT_ALLOWED';
    end if;
    if v_run.result_status not in ('passed', 'rejected-total', 'rejected-vat', 'needs_review') then
        raise exception 'INVOICE_RESULT_NOT_SUPPORTED';
    end if;
    if new.run_id is not null and v_run.id is not null then
        if new.compliance_status is distinct from v_run.result_status then
            raise exception 'INVOICE_COMPLIANCE_STATUS_MISMATCH';
        end if;
    end if;

    return new;
end;
$function$;

drop trigger if exists tr_invoices_require_supported_run on public.invoices;
create trigger tr_invoices_require_supported_run
    before insert or update of source, run_id, organization_id, client_id, compliance_status on public.invoices
    for each row execute function public.fn_invoices_require_completed_supported_run();

-- =====================================================================
-- PART 3: invoice_files (only missing columns)
-- v7 already has: organization_id, invoice_id, filename, file_size,
-- mime_type, file_hash, storage_path, created_at.
-- =====================================================================

alter table public.invoice_files add column if not exists run_id uuid;
alter table public.invoice_files add column if not exists sha256 text;
alter table public.invoice_files add column if not exists uploaded_by uuid references auth.users(id) on delete set null;
alter table public.invoice_files add column if not exists storage_bucket text;
alter table public.invoice_files add column if not exists upload_status text not null default 'uploaded';
alter table public.invoice_files add column if not exists deleted_at timestamptz;

alter table public.invoice_files drop constraint if exists chk_invoice_files_upload_status;
alter table public.invoice_files add constraint chk_invoice_files_upload_status
    check (upload_status in ('pending', 'uploaded', 'cleanup_required', 'deleted')) not valid;

alter table public.invoice_files drop constraint if exists chk_invoice_files_sha256;
alter table public.invoice_files add constraint chk_invoice_files_sha256
    check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$') not valid;

alter table public.invoice_files drop constraint if exists chk_invoice_files_run_required;
alter table public.invoice_files add constraint chk_invoice_files_run_required
    check (run_id is not null) not valid;

alter table public.invoice_files drop constraint if exists chk_invoice_files_bucket_required;
alter table public.invoice_files add constraint chk_invoice_files_bucket_required
    check (run_id is null or storage_bucket = 'invoice-xml-private') not valid;

alter table public.invoice_files drop constraint if exists chk_invoice_files_sha_required;
alter table public.invoice_files add constraint chk_invoice_files_sha_required
    check (run_id is null or sha256 is not null) not valid;

alter table public.invoice_files drop constraint if exists fk_invoice_files_run_org;
alter table public.invoice_files add constraint fk_invoice_files_run_org
    foreign key (run_id, organization_id)
    references public.xml_check_runs(id, organization_id)
    on update cascade
    on delete restrict
    not valid;

create unique index if not exists uq_invoice_files_org_sha256
    on public.invoice_files(organization_id, sha256)
    where sha256 is not null and deleted_at is null;

create unique index if not exists uq_invoice_files_bucket_path
    on public.invoice_files(storage_bucket, storage_path)
    where storage_bucket is not null;

create or replace function public.fn_invoice_files_protect_path()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
    if new.storage_path is distinct from old.storage_path then
        raise exception 'INVOICE_FILE_STORAGE_PATH_IMMUTABLE';
    end if;
    if new.storage_bucket is distinct from old.storage_bucket then
        raise exception 'INVOICE_FILE_STORAGE_BUCKET_IMMUTABLE';
    end if;
    if new.organization_id <> old.organization_id
       or new.sha256 is distinct from old.sha256 then
        raise exception 'INVOICE_FILE_IDENTITY_IMMUTABLE';
    end if;
    return new;
end;
$function$;

drop trigger if exists tr_invoice_files_protect_path on public.invoice_files;
create trigger tr_invoice_files_protect_path
    before update on public.invoice_files
    for each row execute function public.fn_invoice_files_protect_path();

-- =====================================================================
-- PART 4: invoice_checks (only missing columns)
-- v7 already has: id, organization_id, invoice_id, rule_id,
-- rule_set_version (integer), status, message, created_at.
--
-- Version plan: rule_set_version_text is the only read source for new code
-- and reports. The legacy V7 integer column rule_set_version is DEPRECATED
-- (see comment on column below) and stays untouched only for legacy rows; it
-- must not be read by new code or dropped in P1-B.
-- Backfill (Staging, after review):
--   update public.invoice_checks
--      set rule_set_version_text = rule_set_version::text
--    where rule_set_version_text is null;
-- Then validate, and only later consider NOT NULL.
-- =====================================================================

alter table public.invoice_checks alter column invoice_id drop not null;
alter table public.invoice_checks alter column status drop not null;

alter table public.invoice_checks add column if not exists run_id uuid;
alter table public.invoice_checks add column if not exists code text;
alter table public.invoice_checks add column if not exists result text;
alter table public.invoice_checks add column if not exists severity text;
alter table public.invoice_checks add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.invoice_checks add column if not exists location text not null default 'invoice';
alter table public.invoice_checks add column if not exists rule_set_version_text text;

-- DEPRECATED legacy V7 integer column: read rule_set_version_text only.
comment on column public.invoice_checks.rule_set_version is
    'DEPRECATED legacy V7 integer rule_set_version; use rule_set_version_text as the only read source. Column is kept for backward compatibility and must not be dropped in P1-B.';

alter table public.invoice_checks drop constraint if exists chk_invoice_checks_rule_set_version_text;
alter table public.invoice_checks add constraint chk_invoice_checks_rule_set_version_text
    check (
        run_id is null
        or (rule_set_version_text is not null and length(trim(rule_set_version_text)) > 0)
    ) not valid;

alter table public.invoice_checks drop constraint if exists chk_invoice_checks_result;
alter table public.invoice_checks add constraint chk_invoice_checks_result
    check (result is null or result in (
        'passed', 'failed', 'warning', 'needs_review', 'not_applicable'
    )) not valid;

alter table public.invoice_checks drop constraint if exists chk_invoice_checks_severity;
alter table public.invoice_checks add constraint chk_invoice_checks_severity
    check (severity is null or severity in ('error', 'warning', 'info')) not valid;

alter table public.invoice_checks drop constraint if exists chk_invoice_checks_run_fields;
alter table public.invoice_checks add constraint chk_invoice_checks_run_fields
    check (
        run_id is null
        or (code is not null and result is not null and severity is not null)
    ) not valid;

alter table public.invoice_checks drop constraint if exists fk_invoice_checks_run_org;
alter table public.invoice_checks add constraint fk_invoice_checks_run_org
    foreign key (run_id, organization_id)
    references public.xml_check_runs(id, organization_id)
    on update cascade
    on delete restrict
    not valid;

create unique index if not exists uq_invoice_checks_run_code_location
    on public.invoice_checks(run_id, code, location)
    where run_id is not null;

-- =====================================================================
-- PART 5: reports (only missing columns)
-- v7 already has: organization_id, client_id, invoice_id,
-- invoice_check_id, report_title, rule_set_version (integer),
-- summary_data, storage_path, sent_to_email, generated_at.
-- Version plan: rule_set_version_text is the only read source for new code
-- and reports. The legacy V7 integer column rule_set_version is DEPRECATED
-- (see comment on column below) and stays untouched only for legacy rows; it
-- must not be read by new code or dropped in P1-B.
-- Backfill (Staging, after review): copy rule_set_version::text where null.
-- =====================================================================

alter table public.reports add column if not exists run_id uuid;
alter table public.reports add column if not exists status text;
alter table public.reports add column if not exists is_preliminary boolean not null default true;
alter table public.reports add column if not exists engine_version text;
alter table public.reports add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.reports add column if not exists generated_by uuid references auth.users(id) on delete set null;
alter table public.reports add column if not exists rule_set_version_text text;

-- DEPRECATED legacy V7 integer column: read rule_set_version_text only.
comment on column public.reports.rule_set_version is
    'DEPRECATED legacy V7 integer rule_set_version; use rule_set_version_text as the only read source. Column is kept for backward compatibility and must not be dropped in P1-B.';

alter table public.reports drop constraint if exists chk_reports_rule_set_version_text;
alter table public.reports add constraint chk_reports_rule_set_version_text
    check (
        run_id is null
        or (rule_set_version_text is not null and length(trim(rule_set_version_text)) > 0)
    ) not valid;

alter table public.reports drop constraint if exists chk_reports_status;
alter table public.reports add constraint chk_reports_status
    check (status is null or status in (
        'passed', 'rejected-total', 'rejected-vat',
        'needs_review', 'unsupported', 'invalid_file'
    )) not valid;

alter table public.reports drop constraint if exists chk_reports_run_required;
alter table public.reports add constraint chk_reports_run_required
    check (run_id is not null) not valid;

alter table public.reports drop constraint if exists fk_reports_run_org;
alter table public.reports add constraint fk_reports_run_org
    foreign key (run_id, organization_id)
    references public.xml_check_runs(id, organization_id)
    on update cascade
    on delete restrict
    not valid;

create unique index if not exists uq_reports_run_id
    on public.reports(run_id) where run_id is not null;

create or replace function public.fn_reports_require_completed_run()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_run public.xml_check_runs%rowtype;
begin
    if new.run_id is null then
        return new;
    end if;

    select * into v_run
    from public.xml_check_runs
    where id = new.run_id;

    if not found then
        raise exception 'REPORT_RUN_NOT_FOUND';
    end if;
    if v_run.organization_id <> new.organization_id then
        raise exception 'REPORT_RUN_ORG_MISMATCH';
    end if;
    if v_run.run_status <> 'completed' then
        raise exception 'REPORT_RUN_NOT_COMPLETED';
    end if;
    if v_run.result_status in ('invalid_file', 'unsupported') then
        raise exception 'REPORT_NOT_ALLOWED_FOR_REJECTED_FILE';
    end if;
    if new.status is distinct from v_run.result_status then
        raise exception 'REPORT_STATUS_MUST_MATCH_RUN';
    end if;

    return new;
end;
$function$;

drop trigger if exists tr_reports_require_completed_run on public.reports;
create trigger tr_reports_require_completed_run
    before insert or update of run_id, status, organization_id on public.reports
    for each row execute function public.fn_reports_require_completed_run();

-- =====================================================================
-- PART 6: audit_logs (only missing columns)
-- v7 already has: id, organization_id, user_id, action, ip_address,
-- created_at. There is no INSERT policy, so direct authenticated writes
-- are already denied when RLS is enabled. Keep it that way and write audit
-- rows only from SECURITY DEFINER functions.
-- =====================================================================

alter table public.audit_logs add column if not exists target_type text;
alter table public.audit_logs add column if not exists target_id uuid;
alter table public.audit_logs add column if not exists details jsonb not null default '{}'::jsonb;

revoke insert, update, delete on public.audit_logs from anon, authenticated;

-- =====================================================================
-- PART 7: STATE GUARD FOR xml_check_runs
-- =====================================================================

create or replace function public.fn_xml_check_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
    if tg_op = 'INSERT' then
        if new.run_status <> 'received' then
            raise exception 'RUN_MUST_START_AS_RECEIVED';
        end if;
        if new.result_status is not null then
            raise exception 'RESULT_NOT_ALLOWED_BEFORE_COMPLETED';
        end if;
        return new;
    end if;

    if old.run_status = 'completed' and new.run_status <> 'completed' then
        raise exception 'COMPLETED_RUN_IS_IMMUTABLE';
    end if;
    if old.run_status = 'failed' and new.run_status <> 'failed' then
        raise exception 'FAILED_RUN_IS_IMMUTABLE';
    end if;

    if old.result_status is not null and new.result_status is distinct from old.result_status then
        raise exception 'RESULT_STATUS_IS_IMMUTABLE';
    end if;

    if new.run_status <> old.run_status then
        if not (
            (old.run_status = 'received' and new.run_status in ('validating', 'checking', 'failed', 'cleanup_required'))
            or (old.run_status = 'validating' and new.run_status in ('checking', 'failed', 'cleanup_required'))
            or (old.run_status = 'checking' and new.run_status in ('persisting', 'failed', 'cleanup_required'))
            or (old.run_status = 'persisting' and new.run_status in ('completed', 'failed', 'cleanup_required'))
            or (old.run_status = 'cleanup_required' and new.run_status = 'failed')
        ) then
            raise exception 'INVALID_RUN_STATUS_TRANSITION: % -> %', old.run_status, new.run_status;
        end if;
    end if;

    if new.result_status is not null and new.run_status <> 'completed' then
        raise exception 'RESULT_NOT_ALLOWED_BEFORE_COMPLETED';
    end if;

    return new;
end;
$function$;

drop trigger if exists tr_xml_check_runs_guard on public.xml_check_runs;
create trigger tr_xml_check_runs_guard
    before insert or update on public.xml_check_runs
    for each row execute function public.fn_xml_check_runs_guard();

-- =====================================================================
-- PART 8: RPCs
-- Server-only RPCs (persist_check_result and complete_cleanup)
-- are granted to service_role only and reject any other
-- caller with NOT_SERVER_ONLY. The Edge Function passes organization_id and
-- actor user_id after verifying JWT membership; the browser never calls them.
-- =====================================================================

create or replace function public.start_check_run(
    p_client_id uuid,
    p_idempotency_key text,
    p_sha256 text default null,
    p_engine_version text default 'unknown',
    p_rule_set_version text default 'unknown',
    p_country_code text default 'SA'
)
returns table (
    out_run_id uuid,
    out_run_status text,
    out_result_status text,
    out_created boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_user uuid := auth.uid();
    v_org_id uuid;
    v_run_id uuid;
    v_existing public.xml_check_runs%rowtype;
begin
    if v_user is null then
        raise exception 'AUTH_REQUIRED';
    end if;
    if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
        raise exception 'IDEMPOTENCY_KEY_REQUIRED';
    end if;
    if length(p_idempotency_key) > 200 then
        raise exception 'IDEMPOTENCY_KEY_TOO_LONG';
    end if;
    if p_engine_version is null or length(trim(p_engine_version)) = 0 then
        raise exception 'ENGINE_VERSION_REQUIRED';
    end if;
    if p_rule_set_version is null or length(trim(p_rule_set_version)) = 0 then
        raise exception 'RULE_SET_VERSION_REQUIRED';
    end if;
    if p_country_code is null or p_country_code !~ '^[A-Za-z]{2}$' then
        raise exception 'INVALID_COUNTRY_CODE';
    end if;
    if p_sha256 is not null and p_sha256 !~ '^[a-f0-9]{64}$' then
        raise exception 'INVALID_SHA256';
    end if;

    select c.organization_id into v_org_id
    from public.clients c
    join public.organization_members m
      on m.organization_id = c.organization_id
     and m.user_id = v_user
     and m.role in ('owner', 'accountant')
    where c.id = p_client_id
      and c.is_archived = false
    limit 1;

    if v_org_id is null then
        raise exception 'FORBIDDEN_OR_CLIENT_NOT_FOUND';
    end if;

    insert into public.xml_check_runs (
        organization_id, client_id, idempotency_key, sha256,
        run_status, engine_version, rule_set_version, country_code, created_by
    ) values (
        v_org_id, p_client_id, p_idempotency_key, p_sha256,
        'received', p_engine_version, p_rule_set_version,
        upper(coalesce(p_country_code, 'SA')), v_user
    )
    on conflict (organization_id, idempotency_key) do nothing
    returning id into v_run_id;

    if v_run_id is null then
        select * into v_existing
        from public.xml_check_runs r
        where r.organization_id = v_org_id
          and r.idempotency_key = p_idempotency_key;

        if not found then
            raise exception 'IDEMPOTENCY_LOOKUP_FAILED';
        end if;
        if v_existing.client_id <> p_client_id then
            raise exception 'IDEMPOTENCY_KEY_CLIENT_MISMATCH';
        end if;
        if p_sha256 is not null
           and v_existing.sha256 is not null
           and v_existing.sha256 <> p_sha256 then
            raise exception 'IDEMPOTENCY_KEY_SHA256_MISMATCH';
        end if;

        return query
            select v_existing.id, v_existing.run_status, v_existing.result_status, false;
        return;
    end if;

    insert into public.audit_logs (
        organization_id, user_id, action, target_type, target_id, details
    ) values (
        v_org_id, v_user, 'xml_check_run.start', 'xml_check_run', v_run_id,
        jsonb_build_object('client_id', p_client_id)
    );

    return query select v_run_id, 'received'::text, null::text, true;
end;
$function$;

-- UPLOAD / INVOICE_FILES OWNERSHIP CONTRACT:
--   The upload-xml Edge Function is the sole owner of invoice_files creation
--   and upload lifecycle transitions. There is no separate attach RPC in
--   this migration (P1-B Fix Pack): the Edge Function verifies the JWT,
--   membership/role, active hash, uploads server-side with service_role to the
--   deterministic path org/{organization_id}/runs/{run_id}/{sha256}.xml, then
--   verifies object existence, size, MIME, and SHA-256. Only after verification
--   does it insert/transition the invoice_files row to upload_status='uploaded'
--   and call the server-only persist_check_result RPC. persist_check_result
--   validates that an active uploaded invoice_files row exists; it does not
--   accept storage_bucket or storage_path from the browser.

drop function if exists public.persist_check_result(uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb);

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

create or replace function public.mark_cleanup_required(
    p_run_id uuid,
    p_error_code text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_user uuid := auth.uid();
    v_run public.xml_check_runs%rowtype;
begin
    if v_user is null then
        raise exception 'AUTH_REQUIRED';
    end if;
    if p_error_code is null or length(trim(p_error_code)) = 0 then
        raise exception 'ERROR_CODE_REQUIRED';
    end if;

    select * into v_run
    from public.xml_check_runs
    where id = p_run_id
    for update;

    if not found then
        raise exception 'RUN_NOT_FOUND';
    end if;
    if not exists (
        select 1 from public.organization_members m
        where m.organization_id = v_run.organization_id
          and m.user_id = v_user
          and m.role in ('owner', 'accountant')
    ) then
        raise exception 'FORBIDDEN';
    end if;
    if v_run.run_status in ('completed', 'failed') then
        raise exception 'RUN_ALREADY_FINAL';
    end if;

    update public.xml_check_runs
    set run_status = 'cleanup_required',
        error_code = p_error_code
    where id = v_run.id;

    update public.invoice_files
    set upload_status = 'cleanup_required'
    where run_id = v_run.id
      and upload_status <> 'deleted';

    insert into public.audit_logs (
        organization_id, user_id, action, target_type, target_id, details
    ) values (
        v_run.organization_id, v_user, 'xml_check_run.cleanup_required',
        'xml_check_run', v_run.id,
        jsonb_build_object('error_code', p_error_code)
    );
end;
$function$;

drop function if exists public.complete_cleanup(uuid, text);
drop function if exists public.complete_cleanup(uuid, uuid, uuid, text);

-- The Edge Function verifies the object is absent from Storage (404/not_found)
-- after deleting it, then calls this server-only RPC with
-- p_storage_missing_verified = true. Without that attestation the row is never
-- marked deleted and the run stays in cleanup_required.
create or replace function public.complete_cleanup(
    p_organization_id uuid,
    p_actor_user_id uuid,
    p_run_id uuid,
    p_error_code text default null,
    p_storage_missing_verified boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
    v_run public.xml_check_runs%rowtype;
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
    if v_run.run_status <> 'cleanup_required' then
        raise exception 'RUN_NOT_IN_CLEANUP';
    end if;
    if p_storage_missing_verified is not true then
        raise exception 'CLEANUP_DELETION_NOT_VERIFIED';
    end if;

    -- Defensive: never mark an object deleted if another live row references
    -- the same bucket/path. The unique bucket/path index should already make
    -- this impossible; the external Storage delete must follow the same rule.
    if exists (
        select 1
        from public.invoice_files f
        join public.invoice_files o
          on o.storage_bucket = f.storage_bucket
         and o.storage_path = f.storage_path
         and o.id <> f.id
         and o.deleted_at is null
        where f.run_id = v_run.id
          and f.deleted_at is null
          and f.storage_bucket is not null
    ) then
        raise exception 'SHARED_OBJECT_CLEANUP_FORBIDDEN';
    end if;

    update public.xml_check_runs
    set run_status = 'failed',
        error_code = coalesce(nullif(trim(p_error_code), ''), v_run.error_code)
    where id = v_run.id;

    update public.invoice_files
    set upload_status = 'deleted',
        deleted_at = timezone('utc'::text, now())
    where run_id = v_run.id
      and upload_status <> 'deleted';

    insert into public.audit_logs (
        organization_id, user_id, action, target_type, target_id, details
    ) values (
        v_run.organization_id, p_actor_user_id, 'xml_check_run.cleanup_completed',
        'xml_check_run', v_run.id,
        jsonb_build_object(
            'error_code', coalesce(nullif(trim(p_error_code), ''), v_run.error_code)
        )
    );
end;
$function$;

-- =====================================================================
-- PART 9: FUNCTION GRANTS
-- =====================================================================

revoke all on function public.start_check_run(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.persist_check_result(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.mark_cleanup_required(uuid, text) from public, anon;
revoke all on function public.complete_cleanup(uuid, uuid, uuid, text, boolean) from public, anon, authenticated;

grant execute on function public.start_check_run(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.mark_cleanup_required(uuid, text) to authenticated;
grant execute on function public.persist_check_result(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.complete_cleanup(uuid, uuid, uuid, text, boolean) to service_role;

-- =====================================================================
-- MANUAL REVIEW BEFORE APPLYING
--
-- 1. Verify actual v7 state:
--    - Confirm invoices/invoice_files/invoice_checks/reports columns exist
--      exactly as assumed; do not duplicate file_size/mime_type/storage_path.
--    - Confirm invoices has no source/run_id yet, and that invoice_checks and
--      reports still have the integer rule_set_version.
--    - Confirm the auto-generated compliance_status check name or rely on
--      the DO block above to drop any check mentioning compliance_status.
--    - Confirm clients has unique (id, organization_id) and invoices has
--      unique (id, organization_id) before adding composite FKs.
--    - Confirm no existing reports/invoice_checks violate the new NOT VALID
--      checks before VALIDATE CONSTRAINT later.
--    - Confirm (run_id, code, location) uniqueness matches P1-A output; if
--      the parser can emit two checks with the same code and location,
--      widen the key before applying.
--
-- 2. Manual P0-2 and source semantics:
--    - app/check inserts without source/run_id -> source='manual', run_id NULL.
--    - No NOT NULL is added to invoices.run_id; legacy/manual rows stay valid.
--    - The trigger allows manual+NULL and rejects manual+run and xml+NULL.
--    - The XML RPC writes source='xml' explicitly; the browser cannot choose
--      source.
--    - chk_invoices_source is NOT VALID; existing rows get 'manual' from the
--      column default.
--    - Manual updates do not touch source/run_id, so they skip XML checks.
--
-- 3. Rule versions / legacy rows:
--    - V7 integer rule_set_version columns are DEPRECATED and stay untouched
--      only for legacy compatibility (do not drop in P1-B). rule_set_version_text
--      is the only read source in new code and reports. New P1-B rows write
--      rule_set_version_text (text, e.g. 1.0.0 or sa-ubl-2026.1).
--    - Backfill in Staging after review:
--        update public.invoice_checks
--           set rule_set_version_text = rule_set_version::text
--         where rule_set_version_text is null;
--        update public.reports
--           set rule_set_version_text = rule_set_version::text
--         where rule_set_version_text is null;
--      Then VALIDATE and consider NOT NULL. Do not drop the integer columns
--      until all readers/exports are migrated.
--    - invoice_files.run_id, invoice_checks.run_id, reports.run_id are
--      enforced for new rows via NOT VALID checks. Backfill/archive legacy
--      rows, then VALIDATE CONSTRAINT and optionally SET NOT NULL.
--
-- 4. Storage contract:
--    - SQL cannot prove object existence, size, MIME, or SHA-256.
--    - The upload-xml Edge Function is the sole owner of invoice_files
--      attachment and upload lifecycle: it uploads server-side (service_role)
--      to the deterministic path, verifies the object, records the uploaded
--      file, and then calls persist_check_result. There is no attach RPC.
--    - persist_check_result and complete_cleanup are server-only
--      (service_role) and reject direct authenticated calls with
--      NOT_SERVER_ONLY using only auth.role() and session_user (never the
--      SECURITY DEFINER function owner role). They accept organization_id and
--      actor user_id only from the trusted Edge Function and never accept
--      storage_bucket or storage_path from the browser.
--    - On SQL failure after upload: mark_cleanup_required, delete the object,
--      then complete_cleanup. Never move the object.
--    - This migration does NOT create the bucket. Create private
--      invoice-xml-private separately in Staging with 5MB limit and XML MIME
--      types; SELECT/INSERT/DELETE policies, no UPDATE policy.
--
-- 5. SHA-256 re-upload policy:
--    - One active object per (organization_id, sha256); the partial unique
--      index excludes deleted rows.
--    - invoice_files.run_id = the run that uploaded that object. Later runs
--      reuse the row/path and correlate through xml_check_runs.sha256.
--    - The server must detect an active hash before uploading to avoid an
--      orphan object; attach reuses the stored path and never rewrites it.
--    - After cleanup (deleted_at set), a new upload creates a new row/path.
--    - Cleanup must not delete a shared object; complete_cleanup guards the
--      DB, and the external Storage delete must check live references first.
--
-- 6. Staging tests required:
--    - P0-2 manual insert/update still works with source='manual', run_id NULL.
--    - xml+NULL run and manual+run are rejected; xml requires a completed run.
--    - Two organizations x owner/accountant/viewer; cross-org blocked; viewer
--      cannot call write RPCs.
--    - Upload contract: missing object, wrong size/MIME/hash blocked before
--      the RPC; the RPC cannot accept org/bucket/path from the client.
--    - DB failure after upload -> cleanup_required -> delete -> failed; no
--      invoice/report/partial checks remain.
--    - Upload failure -> failed with no invoice_files row.
--    - invalid_file/unsupported -> no invoice and no report; supported result
--      requires an active uploaded file and SHA-256.
--    - Duplicate idempotency key, double click, same-file re-upload, and
--      network retry return the same run/result.
--    - 5MB boundary, wrong MIME, wrong SHA-256, and run/result state
--      violations.
--    - rule_set_version_text written for checks/reports; no full XML in
--      summary/checks/report/audit.
--
-- 7. Do NOT apply to Production:
--    - This is a draft. Apply in Staging only; no Production bucket, no
--      Vercel change, and never expose service_role to the browser.
--    - Existing V7 RLS policies are not dropped. Direct invoice INSERT stays
--      for P0-2 manual rows; XML must use the RPC. Direct audit writes stay
--      revoked.
-- =====================================================================
