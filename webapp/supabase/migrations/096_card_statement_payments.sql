-- 096: Card statement payments recorded as one transaction, with the split
-- kept so undo reverses exactly what was applied (FIN-01, DATA-02, FIN-05).
--
-- Before: a card payment was three separate writes (cash withdrawal, balance-
-- transfer loans, statement) with no idempotency key, and only the latest
-- payment was linked to the statement. The balance-transfer part was not
-- stored, so undo guessed it.
--
-- Now:
--   * card_statement_payments — one row per payment, with the amount taken off
--     each balance-transfer loan (bt_allocations) and an optional idempotency
--     key. Undone payments keep their row, marked undone_at.
--   * card_statement_credits.bt_allocations — the same split for
--     reimbursement credits applied to a statement.
--   * card_statement_pay / card_statement_undo_payment and
--     card_statement_apply_credit / card_statement_reverse_credit — each does
--     every write in ONE transaction, so a failure part-way leaves nothing
--     changed, and a repeated pay with the same key returns the first payment.
--
-- The app still works out the split and the interest (TypeScript, same rules
-- as before) and passes them in; these functions lock the rows, check the
-- amounts against the locked values, and write.
--
-- Older payments and credits (made before this migration) are backfilled. When
-- the card's balance-transfer loans have never had anything paid off them, the
-- split is known to be "nothing to balance transfers" ('[]'). Otherwise the
-- split is unknown (null) and undo refuses rather than guess.
--
-- SECURITY INVOKER: they run as the calling user, so RLS applies. Requires 069
-- and 070. Idempotent: safe to run more than once.

create table if not exists public.card_statement_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  card_statement_id uuid not null references public.card_statements (id) on delete cascade,
  amount numeric(14,2) not null,
  financial_account_id uuid references public.financial_accounts (id) on delete set null,
  savings_transaction_id uuid references public.savings_transactions (id) on delete set null,
  -- [{"loan_id": "<uuid>", "amount": 12.34}, ...] taken off balance-transfer
  -- loans, in the order applied. null = not known (older payment).
  bt_allocations jsonb,
  client_request_id text,
  -- true for rows created by this migration's backfill.
  legacy boolean not null default false,
  undone_at timestamptz,
  created_at timestamptz not null default now()
);

do $$ begin
  alter table public.card_statement_payments
    add constraint card_statement_payments_amount_positive check (amount > 0);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.card_statement_payments
    add constraint card_statement_payments_client_request_id_len
    check (client_request_id is null or char_length(client_request_id) between 1 and 100);
exception when duplicate_object then null;
end $$;

create unique index if not exists card_statement_payments_user_client_request_idx
  on public.card_statement_payments (user_id, client_request_id)
  where client_request_id is not null;

create unique index if not exists card_statement_payments_savings_tx_idx
  on public.card_statement_payments (savings_transaction_id)
  where savings_transaction_id is not null;

create index if not exists card_statement_payments_statement_idx
  on public.card_statement_payments (card_statement_id, created_at desc);

alter table public.card_statement_payments enable row level security;

-- Read, insert and update own rows (the functions run as the caller). No
-- delete policy: rows go only when their statement or user is deleted.
drop policy if exists "Users read own card statement payments" on public.card_statement_payments;
create policy "Users read own card statement payments"
  on public.card_statement_payments for select
  using (user_id = auth.uid());

drop policy if exists "Users insert own card statement payments" on public.card_statement_payments;
create policy "Users insert own card statement payments"
  on public.card_statement_payments for insert
  with check (user_id = auth.uid());

drop policy if exists "Users update own card statement payments" on public.card_statement_payments;
create policy "Users update own card statement payments"
  on public.card_statement_payments for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

alter table public.card_statement_credits
  add column if not exists bt_allocations jsonb;

-- ---------------------------------------------------------------------------
-- Backfill. A card "has had balance-transfer repayments" when any of its BT
-- loans shows amount_paid > 0; only then can an older payment's split be
-- unknown.
insert into public.card_statement_payments (
  user_id, card_statement_id, amount, financial_account_id, savings_transaction_id,
  bt_allocations, legacy, created_at
)
select
  s.user_id,
  s.id,
  round(-t.amount, 2),
  s.payment_financial_account_id,
  t.id,
  case when exists (
    select 1 from public.other_loans l
    where l.user_id = s.user_id
      and l.loan_type = 'balance_transfer'
      and l.source_credit_card_id = s.credit_card_id
      and l.amount_paid > 0
  ) then null else '[]'::jsonb end,
  true,
  t.created_at
from public.card_statements s
join public.savings_transactions t
  on t.id = s.payment_savings_transaction_id and t.user_id = s.user_id
where t.amount < 0
  and not exists (
    select 1 from public.card_statement_payments p where p.savings_transaction_id = t.id
  );

update public.card_statement_credits c
  set bt_allocations = '[]'::jsonb
  from public.card_statements s
  where s.id = c.card_statement_id
    and c.bt_allocations is null
    and not exists (
      select 1 from public.other_loans l
      where l.user_id = s.user_id
        and l.loan_type = 'balance_transfer'
        and l.source_credit_card_id = s.credit_card_id
        and l.amount_paid > 0
    );

-- ---------------------------------------------------------------------------
-- Outstanding = carry-in + statement amount + interest - paid, floored at 0,
-- same as outstandingBalance() / statementCarryIn() in lib/cards/interest-accrual.ts.
create or replace function private.card_statement_outstanding(
  p_carried_forward_in numeric,
  p_actual_amount numeric,
  p_amount_includes_prior_balance boolean,
  p_interest numeric,
  p_amount_paid numeric
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select greatest(0, round(
    case when p_amount_includes_prior_balance and p_actual_amount is not null
      then 0 else coalesce(p_carried_forward_in, 0) end
    + coalesce(p_actual_amount, 0)
    + coalesce(p_interest, 0)
    - coalesce(p_amount_paid, 0), 2));
$$;

revoke all on function private.card_statement_outstanding(numeric, numeric, boolean, numeric, numeric) from public;
grant execute on function private.card_statement_outstanding(numeric, numeric, boolean, numeric, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Take each allocation off its balance-transfer loan (the statement's card,
-- the caller's loan, never more than the loan still owes). Returns the
-- allocations as applied, rounded, and raises if they add up to more than
-- p_limit.
create or replace function private.card_bt_apply(
  p_user_id uuid,
  p_credit_card_id uuid,
  p_allocations jsonb,
  p_limit numeric,
  p_statement_id uuid
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_loan_id uuid;
  v_amount numeric(14,2);
  v_loan other_loans%rowtype;
  v_total numeric(14,2) := 0;
  v_out jsonb := '[]'::jsonb;
  v_next numeric(14,2);
begin
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'Invalid balance transfer split';
  end if;

  for v_item in select value from jsonb_array_elements(p_allocations) loop
    v_loan_id := (v_item ->> 'loan_id')::uuid;
    v_amount := round((v_item ->> 'amount')::numeric, 2);
    if v_loan_id is null or v_amount is null or v_amount <= 0 then
      raise exception 'Invalid balance transfer split';
    end if;

    select * into v_loan from other_loans
      where id = v_loan_id and user_id = p_user_id
      for update;
    if not found
      or v_loan.loan_type <> 'balance_transfer'
      or v_loan.source_credit_card_id is distinct from p_credit_card_id then
      raise exception 'Balance transfer not found for this card';
    end if;
    if v_amount > v_loan.outstanding then
      raise exception 'The balance transfer has changed since this page loaded. Refresh and try again.';
    end if;

    v_next := round(v_loan.outstanding - v_amount, 2);
    update other_loans
      set outstanding = v_next,
          amount_paid = round(amount_paid + v_amount, 2),
          paid_at = case when v_next <= 0 then now() else null end,
          updated_at = now()
      where id = v_loan_id;
    perform private.ledger_audit_append(p_user_id, 'card.pay', 'other_loan', v_loan_id,
      -v_amount, v_next, null, jsonb_build_object('card_statement_id', p_statement_id));

    v_total := v_total + v_amount;
    v_out := v_out || jsonb_build_array(jsonb_build_object('loan_id', v_loan_id, 'amount', v_amount));
  end loop;

  if v_total > round(p_limit, 2) then
    raise exception 'Balance transfer split exceeds the payment';
  end if;
  return v_out;
end;
$$;

-- Put back exactly what card_bt_apply took, last allocation first.
create or replace function private.card_bt_reverse(
  p_user_id uuid,
  p_allocations jsonb,
  p_statement_id uuid
)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_loan_id uuid;
  v_amount numeric(14,2);
  v_next numeric(14,2);
begin
  for v_item in
    select value from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb))
      with ordinality as e(value, n)
      order by n desc
  loop
    v_loan_id := (v_item ->> 'loan_id')::uuid;
    v_amount := round((v_item ->> 'amount')::numeric, 2);
    update other_loans
      set outstanding = round(outstanding + v_amount, 2),
          amount_paid = round(greatest(0, amount_paid - v_amount), 2),
          paid_at = null,
          updated_at = now()
      where id = v_loan_id and user_id = p_user_id
      returning outstanding into v_next;
    if not found then
      raise exception 'Can''t undo this payment: the balance transfer it paid no longer exists.';
    end if;
    perform private.ledger_audit_append(p_user_id, 'card.undo', 'other_loan', v_loan_id,
      v_amount, v_next, null, jsonb_build_object('card_statement_id', p_statement_id));
  end loop;
end;
$$;

revoke all on function private.card_bt_apply(uuid, uuid, jsonb, numeric, uuid) from public;
revoke all on function private.card_bt_reverse(uuid, jsonb, uuid) from public;
grant execute on function private.card_bt_apply(uuid, uuid, jsonb, numeric, uuid) to authenticated, service_role;
grant execute on function private.card_bt_reverse(uuid, jsonb, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Add p_amount to a locked statement's amount_paid (negative to take it off),
-- set paid_at / interest, and return the updated row.
create or replace function private.card_statement_move_paid(
  p_stmt public.card_statements,
  p_delta numeric,
  p_interest numeric,
  p_write_interest boolean
)
returns public.card_statements
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_paid numeric(14,2) := round(p_stmt.amount_paid + p_delta, 2);
  v_interest numeric(14,2) := round(coalesce(p_interest, p_stmt.interest_accrued), 2);
  v_outstanding numeric(14,2);
  v_row card_statements%rowtype;
begin
  v_outstanding := private.card_statement_outstanding(
    p_stmt.carried_forward_in, p_stmt.actual_amount, p_stmt.amount_includes_prior_balance,
    v_interest, v_paid);
  update card_statements
    set amount_paid = v_paid,
        paid_at = case when v_outstanding <= 0 then now() else null end,
        interest_accrued = case
          when not p_write_interest then interest_accrued
          when v_outstanding <= 0 then 0
          else v_interest end,
        updated_at = now()
    where id = p_stmt.id
    returning * into v_row;
  perform private.ledger_audit_append(p_stmt.user_id,
    case when p_delta >= 0 then 'card.pay' else 'card.undo' end,
    'card_statement', p_stmt.id, p_delta, v_outstanding, null, '{}'::jsonb);
  return v_row;
end;
$$;

revoke all on function private.card_statement_move_paid(public.card_statements, numeric, numeric, boolean) from public;
grant execute on function private.card_statement_move_paid(public.card_statements, numeric, numeric, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Pay a statement from a cash account. p_bt_allocations is the part going to
-- the card's balance-transfer loans (from splitCardPaymentAmount). Raises, and
-- changes nothing, if the statement or a loan has moved since the app read it,
-- if the payment is more than is owed, or if the account would overdraw.
create or replace function public.card_statement_pay(
  p_user_id uuid,
  p_statement_id uuid,
  p_amount numeric,
  p_financial_account_id uuid,
  p_interest_accrued numeric,
  p_bt_allocations jsonb default '[]'::jsonb,
  p_expected_amount_paid numeric default null,
  p_note text default '',
  p_occurred_at timestamptz default null,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_amount numeric(14,2) := round(p_amount, 2);
  v_payment card_statement_payments%rowtype;
  v_stmt card_statements%rowtype;
  v_outstanding numeric(14,2);
  v_account financial_accounts%rowtype;
  v_tx jsonb;
  v_tx_id uuid;
  v_applied jsonb;
begin
  perform private.ledger_assert_caller(p_user_id);
  if v_amount is null or v_amount <= 0 then
    raise exception 'Payment amount must be positive';
  end if;

  if p_client_request_id is not null then
    perform private.ledger_idempotency_lock('card_statement_payments', p_user_id, p_client_request_id);
    select * into v_payment from card_statement_payments
      where user_id = p_user_id and client_request_id = p_client_request_id;
    if found then
      select * into v_stmt from card_statements where id = v_payment.card_statement_id;
      return jsonb_build_object('payment', to_jsonb(v_payment), 'statement', to_jsonb(v_stmt), 'replayed', true);
    end if;
  end if;

  select * into v_stmt from card_statements
    where id = p_statement_id and user_id = p_user_id
    for update;
  if not found then
    raise exception 'Statement not found';
  end if;
  if p_expected_amount_paid is not null and v_stmt.amount_paid <> round(p_expected_amount_paid, 2) then
    raise exception 'This statement has changed since the page loaded. Refresh and try again.';
  end if;

  v_outstanding := private.card_statement_outstanding(
    v_stmt.carried_forward_in, v_stmt.actual_amount, v_stmt.amount_includes_prior_balance,
    p_interest_accrued, v_stmt.amount_paid);
  if v_amount > v_outstanding + 0.01 then
    raise exception 'Payment exceeds outstanding balance (%)', trim_scale(v_outstanding);
  end if;

  select * into v_account from financial_accounts
    where id = p_financial_account_id and user_id = p_user_id;
  if not found or v_account.account_type <> 'cash' or v_account.savings_account_id is null then
    raise exception 'Payment must come from a cash account';
  end if;

  -- Raises 'Insufficient balance' (rolling back everything) on overdraft.
  v_tx := public.ledger_apply_savings_transaction(
    p_user_id => p_user_id,
    p_amount => -v_amount,
    p_kind => 'withdrawal',
    p_occurred_at => coalesce(p_occurred_at, now()),
    p_note => coalesce(p_note, ''),
    p_account_id => v_account.savings_account_id
  );
  v_tx_id := (v_tx -> 'transaction' ->> 'id')::uuid;

  v_applied := private.card_bt_apply(p_user_id, v_stmt.credit_card_id,
    coalesce(p_bt_allocations, '[]'::jsonb), v_amount, v_stmt.id);

  v_stmt := private.card_statement_move_paid(v_stmt, v_amount, p_interest_accrued, true);
  update card_statements
    set payment_financial_account_id = p_financial_account_id,
        payment_savings_transaction_id = v_tx_id
    where id = v_stmt.id
    returning * into v_stmt;

  insert into card_statement_payments (
    user_id, card_statement_id, amount, financial_account_id, savings_transaction_id,
    bt_allocations, client_request_id
  ) values (
    p_user_id, v_stmt.id, v_amount, p_financial_account_id, v_tx_id,
    v_applied, p_client_request_id
  )
  returning * into v_payment;

  return jsonb_build_object('payment', to_jsonb(v_payment), 'statement', to_jsonb(v_stmt), 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Undo one payment: put the cash back, put back exactly what it took off each
-- balance-transfer loan, take it off the statement. p_payment_id null = the
-- latest payment still in place (not undone, cash row still there). An already-undone payment returns
-- replayed = true and changes nothing (double-click safe). The statement then
-- links to the latest remaining payment, so earlier ones can be undone too.
create or replace function public.card_statement_undo_payment(
  p_user_id uuid,
  p_statement_id uuid,
  p_payment_id uuid default null,
  p_interest_accrued numeric default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_stmt card_statements%rowtype;
  v_payment card_statement_payments%rowtype;
  v_prev card_statement_payments%rowtype;
begin
  perform private.ledger_assert_caller(p_user_id);

  select * into v_stmt from card_statements
    where id = p_statement_id and user_id = p_user_id
    for update;
  if not found then
    raise exception 'Statement not found';
  end if;

  if p_payment_id is not null then
    select * into v_payment from card_statement_payments
      where id = p_payment_id and card_statement_id = p_statement_id and user_id = p_user_id
      for update;
    if not found then
      raise exception 'Payment not found';
    end if;
    -- No cash row any more: undone already, or its transaction was deleted
    -- some other way (e.g. by the app before this migration's code shipped).
    if v_payment.undone_at is not null or v_payment.savings_transaction_id is null then
      return jsonb_build_object('payment', to_jsonb(v_payment), 'statement', to_jsonb(v_stmt), 'replayed', true);
    end if;
  else
    select * into v_payment from card_statement_payments
      where card_statement_id = p_statement_id and user_id = p_user_id and undone_at is null
        and savings_transaction_id is not null
      order by created_at desc, id desc
      limit 1
      for update;
    if not found then
      raise exception 'No payment to undo';
    end if;
  end if;

  if v_payment.bt_allocations is null then
    raise exception 'This payment was recorded before the app kept its balance transfer split, so it can''t be undone automatically. Adjust the statement and balance transfer by hand instead.';
  end if;
  if v_payment.amount > v_stmt.amount_paid + 0.01 then
    raise exception 'Undo exceeds statement amount paid';
  end if;

  perform public.ledger_delete_savings_transaction(p_user_id, v_payment.savings_transaction_id);

  perform private.card_bt_reverse(p_user_id, v_payment.bt_allocations, v_stmt.id);

  update card_statement_payments set undone_at = now() where id = v_payment.id
    returning * into v_payment;

  v_stmt := private.card_statement_move_paid(v_stmt, -v_payment.amount, p_interest_accrued, false);

  select * into v_prev from card_statement_payments
    where card_statement_id = p_statement_id and user_id = p_user_id and undone_at is null
      and savings_transaction_id is not null
    order by created_at desc, id desc
    limit 1;
  update card_statements
    set payment_financial_account_id = case when v_prev.id is null then null else v_prev.financial_account_id end,
        payment_savings_transaction_id = case when v_prev.id is null then null else v_prev.savings_transaction_id end
    where id = v_stmt.id
    returning * into v_stmt;

  return jsonb_build_object('payment', to_jsonb(v_payment), 'statement', to_jsonb(v_stmt), 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Apply a reimbursement credited on the card as a payment (no cash moves),
-- recording the credit and its balance-transfer split together.
create or replace function public.card_statement_apply_credit(
  p_user_id uuid,
  p_statement_id uuid,
  p_amount numeric,
  p_interest_accrued numeric,
  p_bt_allocations jsonb default '[]'::jsonb,
  p_expected_amount_paid numeric default null,
  p_note text default '',
  p_source_record_type text default null,
  p_source_record_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_amount numeric(14,2) := round(p_amount, 2);
  v_stmt card_statements%rowtype;
  v_outstanding numeric(14,2);
  v_applied jsonb;
  v_credit card_statement_credits%rowtype;
begin
  perform private.ledger_assert_caller(p_user_id);
  if v_amount is null or v_amount <= 0 then
    raise exception 'Payment amount must be positive';
  end if;

  select * into v_stmt from card_statements
    where id = p_statement_id and user_id = p_user_id
    for update;
  if not found then
    raise exception 'Statement not found';
  end if;
  if p_expected_amount_paid is not null and v_stmt.amount_paid <> round(p_expected_amount_paid, 2) then
    raise exception 'This statement has changed since the page loaded. Refresh and try again.';
  end if;

  v_outstanding := private.card_statement_outstanding(
    v_stmt.carried_forward_in, v_stmt.actual_amount, v_stmt.amount_includes_prior_balance,
    p_interest_accrued, v_stmt.amount_paid);
  if v_amount > v_outstanding + 0.01 then
    raise exception 'Payment exceeds outstanding balance (%)', trim_scale(v_outstanding);
  end if;

  v_applied := private.card_bt_apply(p_user_id, v_stmt.credit_card_id,
    coalesce(p_bt_allocations, '[]'::jsonb), v_amount, v_stmt.id);
  v_stmt := private.card_statement_move_paid(v_stmt, v_amount, p_interest_accrued, true);

  insert into card_statement_credits (
    user_id, card_statement_id, amount, note, source_record_type, source_record_id, bt_allocations
  ) values (
    p_user_id, v_stmt.id, v_amount, coalesce(p_note, ''), p_source_record_type, p_source_record_id, v_applied
  )
  returning * into v_credit;

  return jsonb_build_object('credit', to_jsonb(v_credit), 'statement', to_jsonb(v_stmt));
end;
$$;

-- Reverse one reimbursement credit exactly and delete it. Leaves the
-- statement's cash-payment link alone (it may belong to a real payment).
create or replace function public.card_statement_reverse_credit(
  p_user_id uuid,
  p_credit_id uuid,
  p_interest_accrued numeric default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_credit card_statement_credits%rowtype;
  v_stmt card_statements%rowtype;
begin
  perform private.ledger_assert_caller(p_user_id);

  select * into v_credit from card_statement_credits
    where id = p_credit_id and user_id = p_user_id;
  if not found then
    return null;
  end if;
  select * into v_stmt from card_statements
    where id = v_credit.card_statement_id and user_id = p_user_id
    for update;
  if not found then
    raise exception 'Statement not found';
  end if;
  -- Re-read under the statement lock: a concurrent reversal may have won.
  select * into v_credit from card_statement_credits
    where id = p_credit_id and user_id = p_user_id
    for update;
  if not found then
    return null;
  end if;

  if v_credit.bt_allocations is null then
    raise exception 'This card credit was recorded before the app kept its balance transfer split, so it can''t be reversed automatically. Adjust the statement and balance transfer by hand instead.';
  end if;
  if v_credit.amount > v_stmt.amount_paid + 0.01 then
    raise exception 'Undo exceeds statement amount paid';
  end if;

  perform private.card_bt_reverse(p_user_id, v_credit.bt_allocations, v_stmt.id);
  v_stmt := private.card_statement_move_paid(v_stmt, -v_credit.amount, p_interest_accrued, false);
  delete from card_statement_credits where id = v_credit.id;

  return jsonb_build_object('credit', to_jsonb(v_credit), 'statement', to_jsonb(v_stmt));
end;
$$;

revoke all on function public.card_statement_pay(uuid, uuid, numeric, uuid, numeric, jsonb, numeric, text, timestamptz, text) from public, anon;
revoke all on function public.card_statement_undo_payment(uuid, uuid, uuid, numeric) from public, anon;
revoke all on function public.card_statement_apply_credit(uuid, uuid, numeric, numeric, jsonb, numeric, text, text, uuid) from public, anon;
revoke all on function public.card_statement_reverse_credit(uuid, uuid, numeric) from public, anon;
grant execute on function public.card_statement_pay(uuid, uuid, numeric, uuid, numeric, jsonb, numeric, text, timestamptz, text) to authenticated, service_role;
grant execute on function public.card_statement_undo_payment(uuid, uuid, uuid, numeric) to authenticated, service_role;
grant execute on function public.card_statement_apply_credit(uuid, uuid, numeric, numeric, jsonb, numeric, text, text, uuid) to authenticated, service_role;
grant execute on function public.card_statement_reverse_credit(uuid, uuid, numeric) to authenticated, service_role;
