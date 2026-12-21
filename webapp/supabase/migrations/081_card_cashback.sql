-- 081: Cashback credited on a credit card statement.
-- One amount per statement, tied to the statement it appeared on. The bank's
-- statement total already has the cashback taken off, so this never changes what
-- is owed. It is tracked for totals and counted as income (built-in "Cashback"
-- income category) in the month it was credited, without moving any cash account.
-- A row with amount 0 means "checked, no cashback"; no row means "not entered yet".
-- Run after 080_money_columns_2dp_all.sql

create table if not exists card_cashback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  credit_card_id uuid not null references credit_cards (id) on delete cascade,
  card_statement_id uuid not null references card_statements (id) on delete cascade,
  amount numeric(14, 2) not null check (amount >= 0),
  credited_at date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists card_cashback_statement_uidx
  on card_cashback (card_statement_id);

create index if not exists card_cashback_user_credited_idx
  on card_cashback (user_id, credited_at);

alter table card_cashback enable row level security;

drop policy if exists "Users manage own card cashback" on card_cashback;
create policy "Users manage own card cashback"
  on card_cashback for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Built-in "Cashback" income category for existing users (new users get it from the app's seed).
insert into income_categories (user_id, name, slug, sort_order, counts_in_baseline, counts_as_additive)
select distinct user_id, 'Cashback', 'cashback', 8, false, true
from income_categories
on conflict (user_id, slug) do nothing;
