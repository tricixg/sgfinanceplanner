-- 112: Credit card annual fees: what each card charges, when it was approved (the fee falls on
-- each anniversary), and the result of each year's fee.
--
-- * credit_cards.annual_fee: yearly fee including GST. Null = not set up; 0 = the card has no fee.
-- * credit_cards.approved_on: approval date; annual_fee_date_estimated = it is a best guess.
-- * card_annual_fees: one row per card per year. cycle_no is the anniversary (1 = first), not the
--   calendar year, so correcting an approval date from January to December keeps the same row.
--   status null = no result yet (the row only holds the reminders sent).
--
-- Run after 111. Add-only and idempotent: safe to re-run. Run it before deploying the app code.
-- Rollback: Code rollback needs no SQL; old code ignores the new columns and table.

alter table public.credit_cards
  add column if not exists annual_fee numeric(14, 2),
  add column if not exists approved_on date,
  add column if not exists annual_fee_date_estimated boolean not null default false;

alter table public.credit_cards
  drop constraint if exists credit_cards_annual_fee_nonneg;
alter table public.credit_cards
  add constraint credit_cards_annual_fee_nonneg check (annual_fee >= 0);

create table if not exists public.card_annual_fees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  credit_card_id uuid not null references public.credit_cards (id) on delete cascade,
  cycle_no int not null check (cycle_no >= 1),
  status text check (status in ('waived', 'paid', 'cancelled')),
  amount numeric(14, 2) check (amount >= 0),
  waiver_method text check (waiver_method in ('request', 'points', 'spend', 'other')),
  note text not null default '',
  heads_up_sent_at timestamptz,
  check_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists card_annual_fees_card_cycle_uidx
  on public.card_annual_fees (credit_card_id, cycle_no);

create index if not exists card_annual_fees_user_idx
  on public.card_annual_fees (user_id);

alter table public.card_annual_fees enable row level security;

drop policy if exists "Users manage own card annual fees" on public.card_annual_fees;
create policy "Users manage own card annual fees"
  on public.card_annual_fees for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
