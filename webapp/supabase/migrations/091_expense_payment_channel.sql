-- 091: how a card expense was paid, for the reward cap tracker on Credit Cards.
--
-- 'contactless' (phone/watch tap), 'online' or 'other' (physical card, or spend
-- that earns no bonus). Null = not set; an Apple Pay tap that isn't set counts
-- as contactless, so existing rows need no backfill. Idempotent.

alter table public.expenses
  add column if not exists payment_channel text;

alter table public.expenses drop constraint if exists expenses_payment_channel_check;

alter table public.expenses add constraint expenses_payment_channel_check
  check (payment_channel in ('contactless', 'online', 'other'));
