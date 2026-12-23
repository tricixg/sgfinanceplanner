-- 093: Shopee affiliate commission on /content, one row per weekly bill (Monday to Sunday).
--
-- * `amount` is commission only. Pay for brand jobs is recorded in content_payouts, even
--   when Shopee puts both on one bill.
-- * received_on null = not paid yet. Several small weeks can share one deposit, so
--   savings_transaction_id is not unique.
--
-- Run after 092_content_tracker.sql. Idempotent.

create table if not exists public.content_commissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  amount numeric(12, 2) not null check (amount > 0),
  received_on date,
  created_deposit boolean not null default false,
  savings_transaction_id uuid references public.savings_transactions (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  constraint content_commissions_week_unique unique (user_id, week_start)
);

create index if not exists content_commissions_transaction_idx
  on public.content_commissions (savings_transaction_id);

alter table public.content_commissions enable row level security;

drop policy if exists "Users manage own content commissions" on public.content_commissions;
create policy "Users manage own content commissions"
  on public.content_commissions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.content_commissions from anon;
grant select, insert, update, delete on public.content_commissions to authenticated;
