-- =====================================================================
-- FatoraCheck - Corrected Schema Draft V5 (Migration 0001_v5)
-- Database: PostgreSQL / Supabase
-- Execution Order: 1. Tables -> 2. Indexes -> 3. Functions -> 4. Triggers -> 5. RLS & Policies -> 6. Grants & Revokes
-- =====================================================================

create extension if not exists "pgcrypto";

-- =====================================================================
-- PART 1: TABLES CREATION
-- =====================================================================

-- 1. Organizations Table
create table if not exists public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0 and length(name) <= 150),
    commercial_register text,
    vat_number text check (vat_number is null or (length(vat_number) = 15 and vat_number ~ '^[0-9]+$')),
    city text,
    status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
    archived_at timestamptz,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now())
);

-- 2. Organization Members Table
create table if not exists public.organization_members (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    user_id uuid not null references auth.users(id) on delete restrict,
    role text not null default 'accountant' check (role in ('owner', 'accountant', 'viewer')),
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint uq_org_user unique (organization_id, user_id)
);

-- 3. Clients Table (Soft Delete / Archive)
create table if not exists public.clients (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    name text not null check (length(trim(name)) > 0 and length(name) <= 200),
    vat_number text check (vat_number is null or (length(vat_number) = 15 and vat_number ~ '^[0-9]+$')),
    city text,
    is_archived boolean not null default false,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint uq_client_org unique (id, organization_id)
);

-- 4. Invoices Table (Composite FK, Unique invoice number per org & client)
create table if not exists public.invoices (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    client_id uuid not null,
    invoice_number text not null check (length(trim(invoice_number)) > 0 and length(invoice_number) <= 100),
    subtotal numeric(12, 2) not null check (subtotal >= 0),
    vat_rate numeric(5, 2) not null default 15.00 check (vat_rate >= 0),
    total numeric(12, 2) not null check (total >= 0),
    processing_status text not null default 'pending' check (processing_status in ('pending', 'parsed', 'failed')),
    compliance_status text not null default 'unchecked' check (compliance_status in ('unchecked', 'passed', 'rejected-vat', 'rejected-total', 'rejected-xml', 'rejected-rules')),
    action_required text,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint fk_invoice_client_org foreign key (client_id, organization_id)
        references public.clients(id, organization_id)
        on update cascade
        on delete restrict,
    constraint uq_invoice_number_per_client unique (organization_id, client_id, invoice_number)
);

-- 5. Invoice Files Table (Secure Private Storage, Composite FK)
create table if not exists public.invoice_files (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    invoice_id uuid,
    filename text not null,
    file_size integer not null check (file_size > 0),
    mime_type text not null default 'application/xml',
    file_hash text not null,
    storage_path text not null,
    created_at timestamptz not null default timezone('utc'::text, now()),
    constraint fk_file_invoice_org foreign key (invoice_id, organization_id)
        references public.invoices(id, organization_id)
        on update cascade
        on delete set null
);

-- 6. Validation Rules Table (Versioned)
create table if not exists public.validation_rules (
    id uuid primary key default gen_random_uuid(),
    code text not null,
    version integer not null default 1 check (version > 0),
    title text not null,
    description text not null,
    severity text not null check (severity in ('error', 'warning')),
    country text not null default 'SA',
    effective_from timestamptz not null,
    effective_to timestamptz,
    source_reference text,
    is_active boolean not null default true,
    created_at timestamptz not null default timezone('utc'::text, now()),
    constraint uq_rule_code_version unique (code, version)
);

-- 7. Invoice Checks Table (Composite FK, Server-side write only)
create table if not exists public.invoice_checks (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    invoice_id uuid not null,
    rule_id uuid references public.validation_rules(id) on delete restrict,
    rule_set_version integer not null default 1,
    status text not null check (status in ('passed', 'failed')),
    message text not null,
    created_at timestamptz not null default timezone('utc'::text, now()),
    constraint fk_check_invoice_org foreign key (invoice_id, organization_id)
        references public.invoices(id, organization_id)
        on update cascade
        on delete restrict,
    constraint uq_invoice_check_org unique (id, organization_id)
);

-- 8. Reports Table (Composite FKs and check to ensure report links to at least one entity)
create table if not exists public.reports (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    client_id uuid,
    invoice_id uuid,
    invoice_check_id uuid,
    report_title text not null,
    rule_set_version integer not null default 1,
    summary_data jsonb not null default '{}'::jsonb,
    storage_path text,
    sent_to_email text,
    generated_at timestamptz not null default timezone('utc'::text, now()),
    constraint fk_report_client_org foreign key (client_id, organization_id)
        references public.clients(id, organization_id)
        on update cascade
        on delete restrict,
    constraint fk_report_invoice_org foreign key (invoice_id, organization_id)
        references public.invoices(id, organization_id)
        on update cascade
        on delete restrict,
    constraint fk_report_check_org foreign key (invoice_check_id, organization_id)
        references public.invoice_checks(id, organization_id)
        on update cascade
        on delete restrict,
    constraint chk_report_has_reference check (client_id is not null or invoice_id is not null or invoice_check_id is not null)
);

-- 9. Subscriptions Table
create table if not exists public.subscriptions (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict unique,
    plan_type text not null default 'trial' check (plan_type in ('trial', 'monthly', 'annual')),
    status text not null default 'trialing' check (status in ('trialing', 'active', 'past_due', 'paused', 'canceled')),
    trial_ends_at timestamptz not null,
    paddle_subscription_id text unique,
    paddle_customer_id text,
    current_period_end timestamptz,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now())
);

-- 10. Usage Events Table
create table if not exists public.usage_events (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    event_type text not null,
    details jsonb default '{}'::jsonb,
    created_at timestamptz not null default timezone('utc'::text, now())
);

-- 11. Audit Logs Table
create table if not exists public.audit_logs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    user_id uuid references auth.users(id) on delete set null,
    action text not null,
    ip_address text,
    created_at timestamptz not null default timezone('utc'::text, now())
);


-- =====================================================================
-- PART 2: INDEXES
-- =====================================================================

create index idx_org_members_user on public.organization_members(user_id);
create index idx_clients_org on public.clients(organization_id);
create index idx_invoices_org_client on public.invoices(organization_id, client_id);
create index idx_invoices_status on public.invoices(organization_id, compliance_status);
create index idx_invoice_files_org on public.invoice_files(organization_id);
create index idx_invoice_checks_inv on public.invoice_checks(invoice_id);
create index idx_reports_org on public.reports(organization_id);
create index idx_subscriptions_org on public.subscriptions(organization_id);
create index idx_usage_events_org_time on public.usage_events(organization_id, created_at);
create index idx_audit_logs_org on public.audit_logs(organization_id);


-- =====================================================================
-- PART 3: FUNCTIONS & SECURITY DEFINERS
-- =====================================================================

-- 1. Helper function: Get user organization IDs (Secure SECURITY DEFINER)
create or replace function public.fn_get_user_org_ids()
returns setof uuid
language sql
security definer
set search_path = public, pg_temp
as $$
  select organization_id
  from organization_members
  where user_id = auth.uid();
$$;

-- 2. Helper function: Check if user has specific role in org (Secure SECURITY DEFINER)
create or replace function public.fn_user_has_role(p_org_id uuid, p_allowed_roles text[])
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from organization_members
    where organization_id = p_org_id
      and user_id = auth.uid()
      and role = any(p_allowed_roles)
  );
$$;

-- 3. Trigger function: Auto update updated_at timestamp
create or replace function public.fn_update_updated_at_column()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    new.updated_at = timezone('utc'::text, now());
    return new;
end;
$$;


-- 4. Server-side Bootstrap Function (Secure creation with advisory lock against race conditions)
create or replace function public.fn_bootstrap_organization(p_org_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_org_id uuid;
    v_user_id uuid;
    v_lock_key bigint;
begin
    v_user_id := auth.uid();
    if v_user_id is null then
        raise exception 'Authentication required for organization bootstrap.';
    end if;

    -- Validate organization name
    if p_org_name is null or length(trim(p_org_name)) = 0 or length(p_org_name) > 150 then
        raise exception 'Invalid organization name.';
    end if;

    -- Generate advisory lock key based on user_id UUID hash to serialize concurrent bootstrap requests
    v_lock_key := "abs"("hashtext"(v_user_id::text));
    perform pg_advisory_xact_lock(v_lock_key);

    -- Check after acquiring lock to prevent race condition duplicate organizations
    if exists (select 1 from public.organization_members where user_id = v_user_id) then
        raise exception 'User already belongs to an organization.';
    end if;

    -- Create organization within atomic transaction
    insert into public.organizations (name)
    values (trim(p_org_name))
    returning id into v_org_id;

    -- Assign user as owner
    insert into public.organization_members (organization_id, user_id, role)
    values (v_org_id, v_user_id, 'owner');

    -- Create 7-day trial subscription
    insert into public.subscriptions (organization_id, plan_type, status, trial_ends_at)
    values (v_org_id, 'trial', 'trialing', timezone('utc'::text, now() + interval '7 days'));

    return v_org_id;
end;
$$;


-- 5. Member Protection Trigger (Prevent modifying org_id/user_id, deleting/demoting last owner)
create or replace function public.fn_protect_organization_member()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_owner_count integer;
begin
    if TG_OP = 'UPDATE' then
        -- Prevent modifying organization_id or user_id
        if NEW.organization_id != OLD.organization_id or NEW.user_id != OLD.user_id then
            raise exception 'Cannot modify organization_id or user_id of an existing member record.';
        end if;

        -- Prevent demoting last owner
        if OLD.role = 'owner' and NEW.role != 'owner' then
            select count(*) into v_owner_count
            from public.organization_members
            where organization_id = OLD.organization_id
              and role = 'owner';

            if v_owner_count <= 1 then
                raise exception 'Cannot demote the last remaining owner of the organization.';
            end if;
        end if;
    elsif TG_OP = 'DELETE' then
        -- Prevent deleting last owner
        if OLD.role = 'owner' then
            select count(*) into v_owner_count
            from public.organization_members
            where organization_id = OLD.organization_id
              and role = 'owner';

            if v_owner_count <= 1 then
                raise exception 'Cannot delete the last remaining owner of the organization.';
            end if;
        end if;
    end if;
    return coalesce(NEW, OLD);
end;
$$;


-- =====================================================================
-- PART 4: TRIGGERS CREATION
-- =====================================================================

create trigger tr_organizations_updated_at
    before update on public.organizations
    for each row execute function public.fn_update_updated_at_column();

create trigger tr_clients_updated_at
    before update on public.clients
    for each row execute function public.fn_update_updated_at_column();

create trigger tr_invoices_updated_at
    before update on public.invoices
    for each row execute function public.fn_update_updated_at_column();

create trigger tr_subscriptions_updated_at
    before update on public.subscriptions
    for each row execute function public.fn_update_updated_at_column();

create trigger tr_protect_member_mutation
    before update or delete on public.organization_members
    for each row execute function public.fn_protect_organization_member();


-- =====================================================================
-- PART 5: RLS ENABLEMENT & POLICIES
-- =====================================================================

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.clients enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_files enable row level security;
alter table public.validation_rules enable row level security;
alter table public.invoice_checks enable row level security;
alter table public.reports enable row level security;
alter table public.subscriptions enable row level security;
alter table public.usage_events enable row level security;
alter table public.audit_logs enable row level security;

-- 1. Organizations Policies
create policy "Members can view their organizations"
    on public.organizations for select
    using (id in (select public.fn_get_user_org_ids()));

create policy "Owners can update their organization"
    on public.organizations for update
    using (public.fn_user_has_role(id, array['owner']))
    with check (public.fn_user_has_role(id, array['owner']));

-- 2. Organization Members Policies (Strict: UPDATE cannot set role to owner from client)
create policy "Members can view organization members"
    on public.organization_members for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners can insert accountant or viewer members"
    on public.organization_members for insert
    with check (
        public.fn_user_has_role(organization_id, array['owner'])
        and organization_id in (select public.fn_get_user_org_ids())
        and role in ('accountant', 'viewer')
    );

create policy "Owners can update member roles excluding owner promotion"
    on public.organization_members for update
    using (public.fn_user_has_role(organization_id, array['owner']))
    with check (
        public.fn_user_has_role(organization_id, array['owner'])
        and role in ('accountant', 'viewer')
    );

create policy "Owners can delete organization members"
    on public.organization_members for delete
    using (public.fn_user_has_role(organization_id, array['owner']));

-- 3. Clients Policies
create policy "Members can view clients"
    on public.clients for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners and accountants can insert clients"
    on public.clients for insert
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

create policy "Owners and accountants can update clients"
    on public.clients for update
    using (public.fn_user_has_role(organization_id, array['owner', 'accountant']))
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

-- 4. Invoices Policies
create policy "Members can view invoices"
    on public.invoices for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners and accountants can insert invoices"
    on public.invoices for insert
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

create policy "Owners and accountants can update invoices"
    on public.invoices for update
    using (public.fn_user_has_role(organization_id, array['owner', 'accountant']))
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

-- 5. Invoice Files Policies
create policy "Members can view invoice files"
    on public.invoice_files for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners and accountants can insert invoice files"
    on public.invoice_files for insert
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

-- 6. Validation Rules Policies (Read-only for authenticated users on active rules)
create policy "Authenticated users can view active validation rules"
    on public.validation_rules for select
    to authenticated
    using (is_active = true);

-- 7. Invoice Checks Policies (Read for members, NO client-side insert/update/delete)
create policy "Members can view invoice checks"
    on public.invoice_checks for select
    using (organization_id in (select public.fn_get_user_org_ids()));

-- 8. Reports Policies (Read for members, NO client-side insert/update/delete)
create policy "Members can view reports"
    on public.reports for select
    using (organization_id in (select public.fn_get_user_org_ids()));

-- 9. Subscriptions Policies (Read for owner only, NO client-side insert/update/delete)
create policy "Owners can view subscription"
    on public.subscriptions for select
    using (public.fn_user_has_role(organization_id, array['owner']));

-- 10. Usage Events Policies (Read for members, NO client-side write)
create policy "Members can view usage events"
    on public.usage_events for select
    using (organization_id in (select public.fn_get_user_org_ids()));

-- 11. Audit Logs Policies (Read for owners only, NO client-side write)
create policy "Owners can view audit logs"
    on public.audit_logs for select
    using (public.fn_user_has_role(organization_id, array['owner']));


-- =====================================================================
-- PART 6: GRANTS & REVOKES
-- =====================================================================

revoke all on function public.fn_bootstrap_organization(text) from public, anon;
grant execute on function public.fn_bootstrap_organization(text) to authenticated;

revoke all on function public.fn_get_user_org_ids() from public, anon;
grant execute on function public.fn_get_user_org_ids() to authenticated;

revoke all on function public.fn_user_has_role(uuid, text[]) from public, anon;
grant execute on function public.fn_user_has_role(uuid, text[]) to authenticated;
