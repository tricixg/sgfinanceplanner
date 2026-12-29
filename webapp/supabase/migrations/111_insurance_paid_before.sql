-- 111: Premiums paid before the policy was added to the app, for policies whose earlier payments
-- differ from today's premium (e.g. the first year paid in one go). Null = work it out from the
-- due dates and the current premium.
--
-- Run after 110. Add-only and idempotent: safe to re-run. Run it before deploying the
-- app code that saves it.
-- Rollback: Code rollback needs no SQL; the new column is ignored by old code.

alter table public.insurance_policies
  add column if not exists paid_before_amount numeric(14, 2);

alter table public.insurance_policies
  drop constraint if exists insurance_policies_paid_before_amount_nonneg;

alter table public.insurance_policies
  add constraint insurance_policies_paid_before_amount_nonneg check (paid_before_amount >= 0);
