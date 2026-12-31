-- 116: Count an expense towards next month's budget.
--
-- expenses.budget_month ("YYYY-MM"): the month whose budget the expense uses up, when that is the
-- month after it was spent. Null = the month it was spent in. spent_at stays the real date, so card
-- statements, account balances and cashflow are unaffected. A value that is no longer the month
-- after spent_at (the date was edited since) is ignored by the app (lib/expenses/budget-month.ts).
--
-- Run after 115. Add-only and idempotent: safe to re-run. Run it before deploying the app code,
-- which writes the column.
-- Rollback: Code rollback needs no SQL; old code ignores the column and counts every expense in
-- the month it was spent.

alter table public.expenses
  add column if not exists budget_month text;

alter table public.expenses drop constraint if exists expenses_budget_month_check;

alter table public.expenses add constraint expenses_budget_month_check
  check (budget_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
