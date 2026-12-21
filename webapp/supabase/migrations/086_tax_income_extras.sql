-- 086: Income for the tax estimate that isn't recorded in the app as deposits
-- (e.g. payslips from months before the app was used). Per income year (calendar
-- year; YA = year + 1). gross_amount is taxable income; employee_cpf is the
-- employee's compulsory CPF on it, claimed as CPF relief. No account balance moves.
-- Run after 085_income_category_taxable.sql

create table if not exists tax_income_extras (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  income_year smallint not null check (income_year between 2000 and 2100),
  label text not null default '',
  gross_amount numeric(14, 2) not null default 0 check (gross_amount >= 0),
  employee_cpf numeric(14, 2) not null default 0 check (employee_cpf >= 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tax_income_extras_user_year_idx
  on tax_income_extras (user_id, income_year, sort_order);

alter table tax_income_extras enable row level security;

drop policy if exists "Users manage own tax income extras" on tax_income_extras;
create policy "Users manage own tax income extras"
  on tax_income_extras for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
