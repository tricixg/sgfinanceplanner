-- 083: Income tax tracker — one row per Year of Assessment (YA), plus its payment plan.
--
-- tax_assessments holds what the IRAS notice of assessment shows: income lines,
-- deductions (donations, reliefs, expenses), any rebate, the tax payable and its due
-- date, and how it is paid (GIRO instalments or one payment).
-- tax_instalments is the payment plan: one row per month with the amount IRAS
-- deducts (e.g. 11 × 57.45 then 57.42). A payment is an ordinary expense in the
-- user's chosen budget category, linked by expenses.tax_instalment_id; an
-- instalment is paid when such an expense exists.
-- Run after 082_statement_amount_before_cashback.sql

create table if not exists tax_assessments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  year_of_assessment smallint not null check (year_of_assessment between 2000 and 2100),
  -- [{"label": text, "amount": number}]
  income_lines jsonb not null default '[]'::jsonb,
  -- [{"group": "donation" | "relief" | "expense", "label": text, "amount": number}]
  deduction_lines jsonb not null default '[]'::jsonb,
  rebate numeric(14, 2) not null default 0 check (rebate >= 0),
  tax_payable numeric(14, 2) not null default 0 check (tax_payable >= 0),
  due_date date,
  payment_method text not null default 'giro' check (payment_method in ('giro', 'one_time')),
  deduction_day smallint check (deduction_day between 1 and 31),
  default_financial_account_id uuid references financial_accounts (id) on delete set null,
  -- Budget category payments are logged under (matched by name for the payment's month).
  budget_category text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists tax_assessments_user_ya_uidx
  on tax_assessments (user_id, year_of_assessment);

alter table tax_assessments enable row level security;

drop policy if exists "Users manage own tax assessments" on tax_assessments;
create policy "Users manage own tax assessments"
  on tax_assessments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists tax_instalments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  assessment_id uuid not null references tax_assessments (id) on delete cascade,
  seq smallint not null check (seq >= 1),
  due_month text not null check (due_month ~ '^\d{4}-\d{2}$'),
  amount numeric(14, 2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tax_instalments_assessment_idx
  on tax_instalments (assessment_id, seq);

create index if not exists tax_instalments_user_month_idx
  on tax_instalments (user_id, due_month);

alter table tax_instalments enable row level security;

drop policy if exists "Users manage own tax instalments" on tax_instalments;
create policy "Users manage own tax instalments"
  on tax_instalments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

alter table expenses
  add column if not exists tax_instalment_id uuid references tax_instalments (id) on delete set null;

create index if not exists expenses_tax_instalment_id_idx
  on expenses (tax_instalment_id)
  where tax_instalment_id is not null;
