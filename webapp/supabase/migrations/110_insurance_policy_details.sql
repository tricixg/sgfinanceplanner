-- 110: Policy details for the Insurance page: policy number, type, dates, how often the premium is
-- billed, a known future price, the card instalment plan that pays it, and what it covers.
-- monthly_premium keeps its meaning (what Budget counts each month), so nothing that reads it changes.
--
-- Run after 109. Add-only and idempotent: safe to re-run. Run it before deploying the
-- app code that saves the details.
-- Rollback: Code rollback needs no SQL; the new columns are ignored by old code.

alter table public.insurance_policies
  add column if not exists policy_no text not null default '',
  add column if not exists policy_type text not null default 'other',
  add column if not exists ended boolean not null default false,
  add column if not exists start_date date,
  add column if not exists end_date date,
  add column if not exists premium_end_date date,
  add column if not exists frequency text not null default 'monthly',
  add column if not exists premium_amount numeric(14, 2),
  add column if not exists premium_change_on date,
  add column if not exists premium_change_amount numeric(14, 2),
  add column if not exists instalment_loan_id uuid references public.loans (id) on delete set null,
  add column if not exists benefits jsonb not null default '[]'::jsonb;

alter table public.insurance_policies
  drop constraint if exists insurance_policies_policy_type_check,
  drop constraint if exists insurance_policies_frequency_check,
  drop constraint if exists insurance_policies_premium_amount_nonneg,
  drop constraint if exists insurance_policies_premium_change_amount_nonneg,
  drop constraint if exists insurance_policies_benefits_array;

alter table public.insurance_policies
  add constraint insurance_policies_policy_type_check
    check (policy_type in ('term', 'critical', 'accident', 'health', 'life', 'other')),
  add constraint insurance_policies_frequency_check
    check (frequency in ('monthly', 'quarterly', 'half_yearly', 'yearly')),
  add constraint insurance_policies_premium_amount_nonneg check (premium_amount >= 0),
  add constraint insurance_policies_premium_change_amount_nonneg check (premium_change_amount >= 0),
  add constraint insurance_policies_benefits_array check (jsonb_typeof(benefits) = 'array');

create index if not exists insurance_policies_instalment_loan_idx
  on public.insurance_policies (instalment_loan_id);
