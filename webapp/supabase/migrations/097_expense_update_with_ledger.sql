-- 097: Edit an expense and its ledger entry together (DATA-05).
--
-- PATCH /api/expenses/[id] and PATCH /api/transactions/expense/[id] used to
-- update only the expenses row. The cash withdrawal (savings_transactions +
-- account balance) or card ledger row (budget_transactions) written when the
-- expense was created kept the old amount and date, and zero or negative
-- amounts were accepted.
--
-- expense_update_with_ledger does it in one transaction:
--   * amount must be above 0
--   * the linked cash withdrawal moves the account balance by the difference
--     (refused with "Insufficient balance" if that would go below 0)
--   * the linked card ledger row gets the new amount, date, category and note
--   * a loan, BNPL plan or fund payment can't change amount here: what it paid
--     would no longer match (delete it and record it again)
--
-- SECURITY INVOKER (RLS applies). Requires 069, 070, 073. Idempotent.

create or replace function public.expense_update_with_ledger(
  p_user_id uuid,
  p_expense_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_old expenses%rowtype;
  v_new expenses%rowtype;
  v_amount numeric(14,2);
  v_diff numeric(14,2);
  v_tx savings_transactions%rowtype;
  v_balance numeric(14,2);
  v_cash_rows integer;
  v_occurred timestamptz;
  v_note text;
  v_moved_date boolean;
begin
  perform private.ledger_assert_caller(p_user_id);

  select * into v_old from expenses
    where id = p_expense_id and user_id = p_user_id
    for update;
  if not found then
    return null;
  end if;

  v_amount := v_old.amount;
  if p_patch ? 'amount' then
    if jsonb_typeof(p_patch -> 'amount') <> 'number' then
      raise exception 'Amount must be a number above 0';
    end if;
    v_amount := round((p_patch ->> 'amount')::numeric, 2);
    if v_amount is null or v_amount <= 0 then
      raise exception 'Amount must be a number above 0';
    end if;
  end if;
  v_diff := v_amount - v_old.amount;

  if v_diff <> 0 and (
    (v_old.auto_category = 'debt' and (v_old.loan_id is not null or v_old.other_loan_id is not null))
    or (v_old.auto_category = 'bnpl' and v_old.bnpl_id is not null)
    or (v_old.auto_category = 'invest' and v_old.fund_id is not null)
  ) then
    raise exception 'Can''t change the amount of a loan, BNPL or fund payment. Delete it and record it again.';
  end if;

  update expenses set
    amount = v_amount,
    category = case when p_patch ? 'category' then coalesce(p_patch ->> 'category', '') else category end,
    note = case when p_patch ? 'note' then coalesce(p_patch ->> 'note', '') else note end,
    spent_at = case when p_patch ? 'spent_at' then (p_patch ->> 'spent_at')::date else spent_at end,
    spent_time = case when p_patch ? 'spent_time' then (p_patch ->> 'spent_time')::time else spent_time end,
    payment_channel = case when p_patch ? 'payment_channel' then p_patch ->> 'payment_channel' else payment_channel end,
    budget_line_id = case when p_patch ? 'budget_line_id' then (p_patch ->> 'budget_line_id')::uuid else budget_line_id end,
    updated_at = now()
  where id = p_expense_id and user_id = p_user_id
  returning * into v_new;

  v_moved_date := v_new.spent_at is distinct from v_old.spent_at
    or v_new.spent_time is distinct from v_old.spent_time;
  -- Same instant as lib/time/sgt.ts sgtSpentAtToIso (Singapore wall clock, UTC+8).
  v_occurred := ((v_new.spent_at + coalesce(v_new.spent_time, time '00:00')) - interval '8 hours')
    at time zone 'UTC';
  v_note := coalesce(nullif(btrim(v_new.note), ''), nullif(v_new.category, ''), 'Expense');

  -- Cash withdrawal(s). One linked account row is the normal case; a change of
  -- amount is refused if there is more than one, since the split is unknown.
  select count(*) into v_cash_rows from savings_transactions
    where expense_id = p_expense_id and user_id = p_user_id and account_id is not null;
  if v_diff <> 0 and v_cash_rows > 1 then
    raise exception 'This payment is linked to more than one cash entry. Delete it and record it again.';
  end if;

  for v_tx in
    select * from savings_transactions
      where expense_id = p_expense_id and user_id = p_user_id
      order by created_at, id
      for update
  loop
    if v_diff <> 0 and v_tx.account_id is not null then
      update user_savings_accounts
        set balance = balance - v_diff, updated_at = now()
        where id = v_tx.account_id
        returning balance into v_balance;
      if not found then
        raise exception 'Account not found';
      end if;
      if v_balance < 0 then
        raise exception 'Insufficient balance';
      end if;
      perform private.ledger_audit_append(p_user_id, 'expense.update', 'savings_account', v_tx.account_id,
        -v_diff, v_balance, null,
        jsonb_build_object('transaction_id', v_tx.id, 'expense_id', p_expense_id));
    end if;

    update savings_transactions set
      amount = case when v_diff <> 0 then -v_amount else amount end,
      balance_after = case
        when v_diff <> 0 and balance_after is not null then balance_after - v_diff
        else balance_after end,
      occurred_at = case when v_moved_date then v_occurred else occurred_at end,
      note = v_note
    where id = v_tx.id and user_id = p_user_id;
  end loop;

  -- Card ledger row(s): keep them equal to the expense.
  update budget_transactions set
    amount = v_amount,
    spent_at = v_new.spent_at,
    spent_time = case when v_moved_date then coalesce(v_new.spent_time, time '00:00') else spent_time end,
    category = v_new.category,
    note = v_note
  where expense_id = p_expense_id and user_id = p_user_id;

  return to_jsonb(v_new);
end;
$$;

revoke all on function public.expense_update_with_ledger(uuid, uuid, jsonb) from public, anon;
grant execute on function public.expense_update_with_ledger(uuid, uuid, jsonb) to authenticated, service_role;
