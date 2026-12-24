-- 105: how a recurring item is charged to a card (same values as
-- expenses.payment_channel, 091), so its payments count toward the right reward
-- cap, e.g. Spotify is 'online'. Null = not set.
--
-- Run after 104. Add-only and idempotent: safe to re-run. Run it before deploying the
-- app code that saves the setting.
-- Rollback: Code rollback needs no SQL; the new column is ignored by old code.

alter table public.recurring_subscriptions
  add column if not exists payment_channel text;

alter table public.recurring_subscriptions
  drop constraint if exists recurring_subscriptions_payment_channel_check;

alter table public.recurring_subscriptions
  add constraint recurring_subscriptions_payment_channel_check
  check (payment_channel in ('contactless', 'online', 'other'));
