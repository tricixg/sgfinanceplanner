-- 098: Undo restores what a payment actually changed (FIN-05: loans, savings
-- goals, BNPL plans; card statements are covered by 096).
--
-- A loan payment stops the outstanding at 0, a goal's saved amount stops at 0
-- and BNPL months paid stop at the tenure. Undo used to add back the full
-- amount (or one month), so overpaying and then undoing left more owed than
-- before: owe 100, pay 150, undo -> owe 150.
--
-- Each payment now keeps the change it actually made, and undo reverses that:
--   * expenses.loan_applied_amount   — taken off loans.outstanding
--   * expenses.bnpl_months_applied   — added to bnpl_plans.months_paid (0 or 1)
--   * savings_transactions.goal_applied_amount — added to the goal's saved amount
-- Rows written before this migration have no stored value and undo the full
-- amount as before.
--
-- Redefines (same signatures and return shapes): ledger_apply_savings_transaction
-- and ledger_delete_savings_transaction (070), expense_create_with_ledger (073),
-- expense_delete_with_ledger (076). SECURITY INVOKER (RLS applies).
-- Requires 070, 072, 073, 076. Idempotent.

alter table public.expenses
  add column if not exists loan_applied_amount numeric(14,2),
  add column if not exists bnpl_months_applied integer;

alter table public.savings_transactions
  add column if not exists goal_applied_amount numeric(14,2);

-- ---------------------------------------------------------------------------
create or replace function public.ledger_apply_savings_transaction(
  p_user_id uuid,
  p_amount numeric,
  p_kind text default null,
  p_occurred_at timestamptz default null,
  p_note text default '',
  p_goal_id uuid default null,
  p_account_id uuid default null,
  p_pool_id uuid default null,
  p_household_id uuid default null,
  p_expense_id uuid default null,
  p_income_category_id uuid default null,
  p_exclude_from_budget boolean default false,
  p_source_record_type text default null,
  p_source_record_id uuid default null,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_amount numeric(14,2) := round(p_amount, 2);
  v_kind text;
  v_owner uuid;
  v_household uuid;
  v_balance numeric(14,2);
  v_saved numeric(14,2);
  v_goal_applied numeric(14,2);
  v_goal savings_goals%rowtype;
  v_goal_name text;
  v_row savings_transactions%rowtype;
begin
  perform private.ledger_assert_caller(p_user_id);
  if v_amount is null or v_amount = 0 then
    raise exception 'Transaction amount must be non-zero';
  end if;
  if (p_account_id is null) = (p_pool_id is null) then
    raise exception 'Specify exactly one of accountId or poolId';
  end if;
  v_kind := coalesce(p_kind, case when v_amount > 0 then 'deposit' else 'withdrawal' end);

  -- Idempotent replay: same key from the same user returns the first result.
  if p_client_request_id is not null then
    perform private.ledger_idempotency_lock('savings_transactions', p_user_id, p_client_request_id);
    select * into v_row from savings_transactions
      where user_id = p_user_id and client_request_id = p_client_request_id;
    if found then
      select nullif(name, '') into v_goal_name from savings_goals where id = v_row.goal_id;
      return jsonb_build_object('transaction', to_jsonb(v_row), 'goal_name', v_goal_name, 'replayed', true);
    end if;
  end if;

  if p_account_id is not null then
    update user_savings_accounts
      set balance = balance + v_amount, updated_at = now()
      where id = p_account_id
      returning user_id, balance into v_owner, v_balance;
    if not found then
      raise exception 'Account not found';
    end if;
    if v_owner <> p_user_id then
      raise exception 'Forbidden';
    end if;
    if v_balance < 0 then
      raise exception 'Insufficient balance';
    end if;
    perform private.ledger_audit_append(p_user_id, 'savings.apply', 'savings_account', p_account_id,
      v_amount, v_balance, p_client_request_id, jsonb_build_object('kind', v_kind, 'expense_id', p_expense_id));
  else
    if p_household_id is null then
      raise exception 'householdId required for pool transactions';
    end if;
    update savings_pools
      set balance = balance + v_amount, updated_at = now()
      where id = p_pool_id
      returning household_id, balance into v_household, v_balance;
    if not found then
      raise exception 'Pool not found';
    end if;
    if v_household <> p_household_id then
      raise exception 'Pool not in household';
    end if;
    if v_balance < 0 then
      raise exception 'Insufficient balance';
    end if;
    perform private.ledger_audit_append(p_user_id, 'savings.apply', 'savings_pool', p_pool_id,
      v_amount, v_balance, p_client_request_id, jsonb_build_object('kind', v_kind));
  end if;

  if p_goal_id is not null then
    select * into v_goal from savings_goals where id = p_goal_id for update;
    if not found then
      raise exception 'Goal not found';
    end if;
    if p_account_id is not null then
      if v_goal.scope <> 'individual' or v_goal.owner_user_id is distinct from p_user_id then
        raise exception 'Choose a personal savings goal';
      end if;
    else
      if v_goal.scope <> 'shared' or v_goal.household_id is distinct from p_household_id then
        raise exception 'Choose a shared savings goal';
      end if;
    end if;
    -- Same floor at 0 as before (Math.max(0, saved + amount)). Keep the change
    -- actually made, so deleting this row undoes exactly that (FIN-05).
    update savings_goals
      set saved_amount = greatest(0, saved_amount + v_amount), updated_at = now()
      where id = p_goal_id
      returning saved_amount into v_saved;
    v_goal_applied := v_saved - v_goal.saved_amount;
    v_goal_name := nullif(v_goal.name, '');
    perform private.ledger_audit_append(p_user_id, 'savings.apply', 'savings_goal', p_goal_id,
      v_amount, v_saved, p_client_request_id, '{}'::jsonb);
  end if;

  insert into savings_transactions (
    user_id, household_id, account_id, pool_id, goal_id, kind, amount, balance_after,
    note, occurred_at, expense_id, income_category_id, exclude_from_budget,
    source_record_type, source_record_id, client_request_id, goal_applied_amount
  ) values (
    p_user_id, p_household_id, p_account_id, p_pool_id, p_goal_id, v_kind, v_amount, v_balance,
    coalesce(p_note, ''), coalesce(p_occurred_at, now()), p_expense_id, p_income_category_id,
    coalesce(p_exclude_from_budget, false), p_source_record_type, p_source_record_id, p_client_request_id,
    v_goal_applied
  )
  returning * into v_row;

  return jsonb_build_object('transaction', to_jsonb(v_row), 'goal_name', v_goal_name, 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
create or replace function public.ledger_delete_savings_transaction(
  p_user_id uuid,
  p_transaction_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_tx savings_transactions%rowtype;
  v_reverse numeric(14,2);
  v_balance numeric(14,2);
  v_saved numeric(14,2);
begin
  perform private.ledger_assert_caller(p_user_id);
  -- Row lock: a concurrent delete of the same row waits, then finds nothing.
  select * into v_tx from savings_transactions
    where user_id = p_user_id and id = p_transaction_id
    for update;
  if not found then
    return false;
  end if;

  v_reverse := -v_tx.amount;

  if v_tx.account_id is not null then
    update user_savings_accounts
      set balance = balance + v_reverse, updated_at = now()
      where id = v_tx.account_id
      returning balance into v_balance;
    if not found then
      raise exception 'Account not found';
    end if;
    if v_balance < 0 then
      raise exception 'Insufficient balance';
    end if;
    perform private.ledger_audit_append(p_user_id, 'savings.delete', 'savings_account', v_tx.account_id,
      v_reverse, v_balance, null, jsonb_build_object('transaction_id', v_tx.id));
  elsif v_tx.pool_id is not null then
    update savings_pools
      set balance = balance + v_reverse, updated_at = now()
      where id = v_tx.pool_id
      returning balance into v_balance;
    if not found then
      raise exception 'Pool not found';
    end if;
    if v_balance < 0 then
      raise exception 'Insufficient balance';
    end if;
    perform private.ledger_audit_append(p_user_id, 'savings.delete', 'savings_pool', v_tx.pool_id,
      v_reverse, v_balance, null, jsonb_build_object('transaction_id', v_tx.id));
  end if;

  if v_tx.goal_id is not null then
    -- Undo the change this row actually made (older rows: the full amount).
    update savings_goals
      set saved_amount = greatest(0, saved_amount - coalesce(v_tx.goal_applied_amount, v_tx.amount)),
          updated_at = now()
      where id = v_tx.goal_id
      returning saved_amount into v_saved;
    if not found then
      raise exception 'Goal not found';
    end if;
    perform private.ledger_audit_append(p_user_id, 'savings.delete', 'savings_goal', v_tx.goal_id,
      -coalesce(v_tx.goal_applied_amount, v_tx.amount), v_saved, null, jsonb_build_object('transaction_id', v_tx.id));
  end if;

  delete from savings_transactions where id = v_tx.id and user_id = p_user_id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
create or replace function public.expense_create_with_ledger(
  p_user_id uuid,
  p_expense jsonb,
  p_loan_id uuid default null,
  p_bnpl_id uuid default null,
  p_fund jsonb default null,
  p_ledger jsonb default null,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_existing expenses%rowtype;
  v_expense jsonb;
  v_expense_id uuid;
  v_amount numeric;
  v_before numeric;
  v_after numeric;
begin
  perform private.ledger_assert_caller(p_user_id);

  if p_client_request_id is not null then
    perform private.ledger_idempotency_lock('expenses', p_user_id, p_client_request_id);
    select * into v_existing from expenses
      where user_id = p_user_id and client_request_id = p_client_request_id;
    if found then
      return jsonb_build_object('expense', to_jsonb(v_existing), 'replayed', true);
    end if;
  end if;

  v_expense := private.ledger_insert_row(
    'public.expenses',
    (coalesce(p_expense, '{}'::jsonb) - 'id' - 'client_request_id')
      || jsonb_build_object('user_id', p_user_id, 'client_request_id', p_client_request_id)
  );
  v_expense_id := (v_expense ->> 'id')::uuid;
  v_amount := (v_expense ->> 'amount')::numeric;

  -- Keep what each payment actually changed (a payment above the outstanding
  -- stops at 0, a BNPL month past the tenure isn't counted), so a delete
  -- restores exactly that (FIN-05).
  if p_loan_id is not null then
    select outstanding into v_before from loans
      where id = p_loan_id and user_id = p_user_id
      for update;
    v_after := public.ledger_adjust_loan_outstanding(p_user_id, p_loan_id, -v_amount);
    update expenses set loan_applied_amount = round(v_before - v_after, 2)
      where id = v_expense_id
      returning to_jsonb(expenses.*) into v_expense;
  end if;

  if p_bnpl_id is not null then
    select months_paid into v_before from bnpl_plans
      where id = p_bnpl_id and user_id = p_user_id
      for update;
    v_after := public.ledger_adjust_bnpl_months_paid(p_user_id, p_bnpl_id, 1);
    update expenses set bnpl_months_applied = (v_after - v_before)::integer
      where id = v_expense_id
      returning to_jsonb(expenses.*) into v_expense;
  end if;

  if p_fund is not null then
    perform public.ledger_apply_fund_transaction(
      p_user_id => p_user_id,
      p_fund_id => (p_fund ->> 'fund_id')::uuid,
      p_amount => v_amount,
      p_kind => 'deposit',
      p_note => coalesce(p_fund ->> 'note', '')
    );
  end if;

  if p_ledger is not null then
    if p_ledger ->> 'type' = 'savings' then
      perform public.ledger_apply_savings_transaction(
        p_user_id => p_user_id,
        p_amount => -v_amount,
        p_kind => 'withdrawal',
        p_occurred_at => (p_ledger ->> 'occurred_at')::timestamptz,
        p_note => coalesce(p_ledger ->> 'note', ''),
        p_account_id => (p_ledger ->> 'account_id')::uuid,
        p_expense_id => v_expense_id
      );
    elsif p_ledger ->> 'type' = 'budget' then
      perform private.ledger_insert_row(
        'public.budget_transactions',
        coalesce(p_ledger -> 'row', '{}'::jsonb)
          || jsonb_build_object('user_id', p_user_id, 'expense_id', v_expense_id)
      );
    else
      raise exception 'Unknown ledger type';
    end if;
  end if;

  return jsonb_build_object('expense', v_expense, 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
create or replace function public.expense_delete_with_ledger(
  p_user_id uuid,
  p_expense_id uuid,
  p_restore_bnpl boolean default true,
  p_reverse_fund boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_exp expenses%rowtype;
  v_value numeric;
  v_fund_balance numeric;
begin
  perform private.ledger_assert_caller(p_user_id);

  select * into v_exp from expenses
    where id = p_expense_id and user_id = p_user_id
    for update;
  if not found then
    return null;
  end if;

  -- Throws (and so deletes nothing) if a cash restore would overdraw.
  perform public.ledger_reverse_expense(p_user_id, p_expense_id);

  delete from expenses where id = p_expense_id and user_id = p_user_id;

  if v_exp.auto_category = 'debt' and v_exp.loan_id is not null then
    update loans
      set outstanding = greatest(0, round(outstanding + coalesce(v_exp.loan_applied_amount, v_exp.amount), 2)),
          updated_at = now()
      where id = v_exp.loan_id and user_id = p_user_id
      returning outstanding into v_value;
    if not found then
      raise exception 'Can''t delete this payment: the loan it paid no longer exists.';
    end if;
    perform private.ledger_audit_append(p_user_id, 'expense.delete', 'loan', v_exp.loan_id,
      coalesce(v_exp.loan_applied_amount, v_exp.amount), v_value, null, jsonb_build_object('expense_id', p_expense_id));
  end if;

  if v_exp.auto_category = 'debt' and v_exp.other_loan_id is not null then
    update other_loans
      set outstanding = round(outstanding + v_exp.amount, 2),
          amount_paid = round(greatest(0, amount_paid - v_exp.amount), 2),
          paid_at = null,
          updated_at = now()
      where id = v_exp.other_loan_id and user_id = p_user_id
      returning outstanding into v_value;
    if not found then
      raise exception 'Can''t delete this payment: the personal loan it paid no longer exists.';
    end if;
    perform private.ledger_audit_append(p_user_id, 'expense.delete', 'other_loan', v_exp.other_loan_id,
      v_exp.amount, v_value, null, jsonb_build_object('expense_id', p_expense_id));
  end if;

  if p_restore_bnpl and v_exp.auto_category = 'bnpl' and v_exp.bnpl_id is not null then
    update bnpl_plans
      set months_paid = greatest(0, least(tenure_months, months_paid - coalesce(v_exp.bnpl_months_applied, 1))),
          updated_at = now()
      where id = v_exp.bnpl_id and user_id = p_user_id
      returning months_paid into v_value;
    if not found then
      raise exception 'Can''t delete this payment: the BNPL plan it paid no longer exists.';
    end if;
    perform private.ledger_audit_append(p_user_id, 'expense.delete', 'bnpl_plan', v_exp.bnpl_id,
      -coalesce(v_exp.bnpl_months_applied, 1), v_value, null, jsonb_build_object('expense_id', p_expense_id));
  end if;

  if p_reverse_fund and v_exp.auto_category = 'invest' and v_exp.fund_id is not null then
    select balance into v_fund_balance from investment_funds
      where id = v_exp.fund_id and user_id = p_user_id
      for update;
    if not found then
      raise exception 'Can''t delete this payment: the fund it went into no longer exists.';
    end if;
    if v_fund_balance < round(v_exp.amount, 2) then
      raise exception 'Can''t delete this payment: the fund no longer holds enough to reverse it (it has $%, this payment was $%).',
        to_char(v_fund_balance, 'FM999,999,999,990.00'), to_char(v_exp.amount, 'FM999,999,999,990.00');
    end if;
    perform public.ledger_apply_fund_transaction(
      p_user_id => p_user_id,
      p_fund_id => v_exp.fund_id,
      p_amount => -v_exp.amount,
      p_kind => 'withdrawal',
      p_note => 'Reversed recurring invest payment'
    );
  end if;

  return jsonb_build_object('expense', to_jsonb(v_exp), 'warnings', '[]'::jsonb);
end;
$$;

revoke all on function public.ledger_apply_savings_transaction(uuid, numeric, text, timestamptz, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, uuid, text) from public, anon;
revoke all on function public.ledger_delete_savings_transaction(uuid, uuid) from public, anon;
revoke all on function public.expense_create_with_ledger(uuid, jsonb, uuid, uuid, jsonb, jsonb, text) from public, anon;
revoke all on function public.expense_delete_with_ledger(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.ledger_apply_savings_transaction(uuid, numeric, text, timestamptz, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, uuid, text) to authenticated, service_role;
grant execute on function public.ledger_delete_savings_transaction(uuid, uuid) to authenticated, service_role;
grant execute on function public.expense_create_with_ledger(uuid, jsonb, uuid, uuid, jsonb, jsonb, text) to authenticated, service_role;
grant execute on function public.expense_delete_with_ledger(uuid, uuid, boolean, boolean) to authenticated, service_role;
