-- 106: adds 'singtel' to the payment channels (091, 105): Singtel and GOMO bills
-- have their own cashback rate and cap on the Singtel-UOB card.
--
-- Run after 105. Only widens two checks, and idempotent: safe to re-run. Run it before
-- deploying the app code that saves the value.
-- Rollback: Code rollback needs no SQL; old code reads 'singtel' as not set.

alter table public.expenses drop constraint if exists expenses_payment_channel_check;

alter table public.expenses add constraint expenses_payment_channel_check
  check (payment_channel in ('contactless', 'online', 'singtel', 'other'));

alter table public.recurring_subscriptions
  drop constraint if exists recurring_subscriptions_payment_channel_check;

alter table public.recurring_subscriptions
  add constraint recurring_subscriptions_payment_channel_check
  check (payment_channel in ('contactless', 'online', 'singtel', 'other'));
