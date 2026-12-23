-- 102: Link travel settlements to the money they created by id (DATA-09).
--
-- A settlement with a companion also creates money in your accounts: one or
-- more cash deposits for "they paid me", or a Travel expense for "I paid them".
-- When that money is deleted from Transactions, the settlement has to shrink
-- by the same amount. Until now the app found the settlement again by reading
-- the trip and companion names back out of the deposit or expense note, so
-- renaming the trip or the companion broke the link. (The settlement's own
-- savings_transaction_id did not help: it points at the first deposit only,
-- and is set to null as that deposit is deleted, before the app looks.)
--
-- travel_settlement_records keeps one row per deposit or expense a settlement
-- created. The record side has no foreign key on purpose: the row must still
-- be there right after the deposit or expense is deleted, so the app can find
-- the settlement. The app removes the row once it has updated the settlement,
-- and rows go with their settlement when it is deleted.
--
-- Backfill: links what the old note matching would have found, using today's
-- trip and companion names, and only where exactly one settlement fits.
-- Safe to re-run (it skips records already linked), for example once more
-- after the new code is deployed.
--
-- Run after 101_function_permissions.sql. Idempotent. Add-only: one new table.
-- Rollback: drop table public.travel_settlement_records; (the app then falls
-- back to note matching, as before).

create table if not exists public.travel_settlement_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  settlement_id uuid not null references public.travel_companion_settlements (id) on delete cascade,
  savings_transaction_id uuid,
  expense_id uuid,
  created_at timestamptz not null default now(),
  constraint travel_settlement_records_one_record
    check (num_nonnulls(savings_transaction_id, expense_id) = 1)
);

create unique index if not exists travel_settlement_records_savings_txn_uidx
  on public.travel_settlement_records (savings_transaction_id)
  where savings_transaction_id is not null;

create unique index if not exists travel_settlement_records_expense_uidx
  on public.travel_settlement_records (expense_id)
  where expense_id is not null;

create index if not exists travel_settlement_records_settlement_idx
  on public.travel_settlement_records (settlement_id);

alter table public.travel_settlement_records enable row level security;

drop policy if exists "Users manage own travel settlement records" on public.travel_settlement_records;
create policy "Users manage own travel settlement records"
  on public.travel_settlement_records for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.travel_companion_settlements s
      where s.id = settlement_id and s.user_id = (select auth.uid())
    )
  );

revoke all on public.travel_settlement_records from anon;
grant select, insert, update, delete on public.travel_settlement_records to authenticated;

-- Backfill 1: the deposit each settlement already points at.
insert into public.travel_settlement_records (user_id, settlement_id, savings_transaction_id)
select s.user_id, s.id, s.savings_transaction_id
from public.travel_companion_settlements s
join public.savings_transactions st
  on st.id = s.savings_transaction_id and st.user_id = s.user_id
where s.savings_transaction_id is not null
  and not exists (
    select 1 from public.travel_settlement_records r
    where r.savings_transaction_id = s.savings_transaction_id
  )
on conflict do nothing;

-- Backfill 2: the other deposits of "they paid me" settlements (one per trip
-- expense covered, plus any lump), matched by note, account and day. When the
-- settlement points at its first deposit, the others were made at the same
-- instant. Linked only where exactly one settlement fits the deposit.
with candidates as (
  select s.user_id, s.id as settlement_id, st.id as savings_transaction_id
  from public.travel_companion_settlements s
  join public.travel_trips t on t.id = s.trip_id
  join public.travel_trip_companions c on c.id = s.companion_id
  join public.financial_accounts fa
    on fa.id = s.financial_account_id and fa.user_id = s.user_id
  join public.savings_transactions st
    on st.user_id = s.user_id
   and st.account_id = fa.savings_account_id
   and st.kind = 'deposit'
   and (st.occurred_at at time zone 'Asia/Singapore')::date = s.settled_at
  left join public.savings_transactions first_txn
    on first_txn.id = s.savings_transaction_id
  where s.direction = 'received'
    and (first_txn.id is null or st.occurred_at = first_txn.occurred_at)
    and (
      st.note = 'lump reimbursement: ' || btrim(t.name)
      or left(st.note, length('share reimbursement: ' || btrim(t.name) || ' — ' || btrim(c.name) || ' · '))
         = 'share reimbursement: ' || btrim(t.name) || ' — ' || btrim(c.name) || ' · '
    )
    and not exists (
      select 1 from public.travel_settlement_records r
      where r.savings_transaction_id = st.id
    )
),
unique_candidates as (
  select * from (
    select candidates.*, count(*) over (partition by savings_transaction_id) as fits
    from candidates
  ) x
  where fits = 1
)
insert into public.travel_settlement_records (user_id, settlement_id, savings_transaction_id)
select user_id, settlement_id, savings_transaction_id from unique_candidates
on conflict do nothing;

-- Backfill 3: the Travel expense of each "I paid them" settlement, matched by
-- note, day and account. Linked only where the expense fits one settlement
-- and the settlement fits one expense.
with candidates as (
  select s.user_id, s.id as settlement_id, e.id as expense_id
  from public.travel_companion_settlements s
  join public.travel_trips t on t.id = s.trip_id
  join public.travel_trip_companions c on c.id = s.companion_id
  join public.expenses e
    on e.user_id = s.user_id
   and e.category = 'Travel'
   and e.spent_at = s.settled_at
   and e.note = 'paid back ' || btrim(c.name) || ': ' || btrim(t.name)
   and e.financial_account_id is not distinct from s.financial_account_id
  where s.direction = 'paid'
    and not exists (
      select 1 from public.travel_settlement_records r where r.expense_id = e.id
    )
    and not exists (
      select 1 from public.travel_settlement_records r
      where r.settlement_id = s.id and r.expense_id is not null
    )
),
unique_candidates as (
  select * from (
    select candidates.*,
      count(*) over (partition by expense_id) as settlements_fit,
      count(*) over (partition by settlement_id) as expenses_fit
    from candidates
  ) x
  where settlements_fit = 1 and expenses_fit = 1
)
insert into public.travel_settlement_records (user_id, settlement_id, expense_id)
select user_id, settlement_id, expense_id from unique_candidates
on conflict do nothing;
