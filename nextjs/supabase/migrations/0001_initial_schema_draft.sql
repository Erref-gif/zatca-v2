-- =====================================================================
-- FatoraCheck - Initial Schema Draft (Migration 0001)
-- Database: PostgreSQL / Supabase
-- Constraints: No CASCADE deletes on financial/invoice tables, Strict RLS,
-- Composite Foreign Keys, Secure SECURITY DEFINER functions.
-- =====================================================================

-- 1. Extensions
create extension if not exists "pgcrypto";

-- 2. Security Helper Functions
-- Safe SECURITY DEFINER function to get organizations associated with current user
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

-- Safe helper function to check if current user has specific role(s) in an organization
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

-- 3. Organizations Table
create table if not exists public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0),
    commercial_register text,
    vat_number text check (vat_number is null or (length(vat_number) = 15 and vat_number ~ '^[0-9]+$')),
    city text,
    status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
    archived_at timestamptz,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now())
);

-- 4. Organization Members Table
create table if not exists public.organization_members (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    user_id uuid not null references auth.users(id) on delete restrict,
    role text not null default 'accountant' check (role in ('owner', 'accountant', 'viewer')),
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint uq_org_user unique (organization_id, user_id)
);

-- 5. Clients Table (with Soft Delete / Archive)
create table if not exists public.clients (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    name text not null check (length(trim(name)) > 0),
    vat_number text check (vat_number is null or (length(vat_number) = 15 and vat_number ~ '^[0-9]+$')),
    city text,
    is_archived boolean not null default false,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    -- Composite unique key to support composite foreign keys from invoices
    constraint uq_client_org unique (id, organization_id)
);

-- 6. Invoices Table (Strict No-Cascade Delete, Composite FK)
create table if not exists public.invoices (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    client_id uuid not null,
    invoice_number text not null check (length(trim(invoice_number)) > 0),
    subtotal numeric(12, 2) not null check (subtotal >= 0),
    vat_rate numeric(5, 2) not null default 15.00 check (vat_rate >= 0),
    total numeric(12, 2) not null check (total >= 0),
    processing_status text not null default 'pending' check (processing_status in ('pending', 'parsed', 'failed')),
    compliance_status text not null default 'unchecked' check (compliance_status in ('unchecked', 'passed', 'rejected-vat', 'rejected-total', 'rejected-xml', 'rejected-rules')),
    action_required text,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    -- Composite foreign key guarantees that client_id belongs to the exact same organization_id
    constraint fk_invoice_client_org foreign key (client_id, organization_id)
        references public.clients(id, organization_id)
        on update cascade
        on delete restrict
);

-- 7. Invoice Files Table (Secure Private Storage)
create table if not exists public.invoice_files (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    invoice_id uuid references public.invoices(id) on delete set null,
    filename text not null,
    file_size integer not null check (file_size > 0),
    mime_type text not null default 'application/xml',
    file_hash text not null,
    storage_path text not null,
    created_at timestamptz not null default timezone('utc'::text, now())
);

-- 8. Validation Rules Table (Versioned)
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

-- 9. Invoice Checks Table (Rule execution results)
create table if not exists public.invoice_checks (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    invoice_id uuid not null references public.invoices(id) on delete restrict,
    rule_id uuid references public.validation_rules(id) on delete restrict,
    rule_set_version integer not null default 1,
    status text not null check (status in ('passed', 'failed')),
    message text not null,
    created_at timestamptz not null default timezone('utc'::text, now())
);

-- 10. Reports Table
create table if not exists public.reports (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    client_id uuid references public.clients(id) on delete restrict,
    report_title text not null,
    rule_set_version integer not null default 1,
    summary_data jsonb not null default '{}'::jsonb,
    storage_path text,
    sent_to_email text,
    generated_at timestamptz not null default timezone('utc'::text, now())
);

-- 11. Subscriptions Table (Centralized Trial & Paddle integration)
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

-- 12. Usage Events Table (Rate limiting & usage tracking)
create table if not exists public.usage_events (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    event_type text not null,
    details jsonb default '{}'::jsonb,
    created_at timestamptz not null default timezone('utc'::text, now())
);

-- 13. Audit Logs Table
create table if not exists public.audit_logs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete restrict,
    user_id uuid references auth.users(id) on delete set null,
    action text not null,
    ip_address text,
    created_at timestamptz not null default timezone('utc'::text, now())
);

-- =====================================================================
-- Indexes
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
-- Row Level Security (RLS) Enablement & Policies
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
create policy "Users can view their organizations"
    on public.organizations for select
    using (id in (select public.fn_get_user_org_ids()));

create policy "Owners can update their organization"
    on public.organizations for update
    using (public.fn_user_has_role(id, array['owner']))
    with check (public.fn_user_has_role(id, array['owner']));

-- 2. Organization Members Policies
create policy "Members can view organization members"
    on public.organization_members for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners can manage organization members"
    on public.organization_members for all
    using (public.fn_user_has_role(organization_id, array['owner']))
    with check (public.fn_user_has_role(organization_id, array['owner']));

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

-- 6. Validation Rules Policies (Public read for active rules)
create policy "Anyone authenticated can view validation rules"
    on public.validation_rules for select
    to authenticated
    using (is_active = true);

-- 7. Invoice Checks Policies
create policy "Members can view invoice checks"
    on public.invoice_checks for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners and accountants can insert invoice checks"
    on public.invoice_checks for insert
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

-- 8. Reports Policies
create policy "Members can view reports"
    on public.reports for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners and accountants can insert reports"
    on public.reports for insert
    with check (public.fn_user_has_role(organization_id, array['owner', 'accountant']));

-- 9. Subscriptions Policies
create policy "Members can view subscription"
    on public.subscriptions for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "Owners can manage subscription"
    on public.subscriptions for all
    using (public.fn_user_has_role(organization_id, array['owner']))
    with check (public.fn_user_has_role(organization_id, array['owner']));

-- 10. Usage Events Policies
create policy "Members can view usage events"
    on public.usage_events for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "System or members can insert usage events"
    on public.usage_events for insert
    with check (organization_id in (select public.fn_get_user_org_ids()));

-- 11. Audit Logs Policies
create policy "Members can view audit logs"
    on public.audit_logs for select
    using (organization_id in (select public.fn_get_user_org_ids()));

create policy "System can insert audit logs"
    on public.audit_logs for insert
    with check (organization_id in (select public.fn_get_user_org_ids()));
