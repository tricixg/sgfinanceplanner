-- 090: Change an expense's pay-from account, moving its ledger entry with it.
--
-- Used by the Telegram message sent for each Apple Pay tap ("Change card").
-- * expenses.wallet_card: the card name Wallet sent, so a corrected card is
--   reused the next time the same Wallet card is tapped.
-- * expense_change_account_with_ledger: undo the old ledger entry (073's
--   ledger_reverse_expense), relink the expense, write the new entry — one
--   transaction. Any failure leaves the expense as it was.
--
-- SECURITY INVOKER (RLS applies). Requires 070 and 073. Idempotent.

alter table public.expenses
  add column if not exists wallet_card text;

-- p_ledger: same shape as in expense_create_with_ledger. The amount always
-- comes from the expense, not from p_ledger.
create or replace function public.expense_change_account_with_ledger(
  p_user_id uuid,
  p_expense_id uuid,
  p_financial_account_id uuid,
  p_ledger jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_exp expenses%rowtype;
begin
  perform private.ledger_assert_caller(p_user_id);

  select * into v_exp from expenses
    where id = p_expense_id and user_id = p_user_id
    for update;
  if not found then
    raise exception 'Expense not found';
  end if;

  if not exists (
    select 1 from financial_accounts where id = p_financial_account_id and user_id = p_user_id
  ) then
    raise exception 'Invalid financial account';
  end if;

  if v_exp.financial_account_id is not distinct from p_financial_account_id then
    return to_jsonb(v_exp);
  end if;

  perform public.ledger_reverse_expense(p_user_id, p_expense_id);

  update expenses
    set financial_account_id = p_financial_account_id, updated_at = now()
    where id = p_expense_id and user_id = p_user_id
    returning * into v_exp;

  if p_ledger is not null then
    if p_ledger ->> 'type' = 'savings' then
      perform public.ledger_apply_savings_transaction(
        p_user_id => p_user_id,
        p_amount => -v_exp.amount,
        p_kind => 'withdrawal',
        p_occurred_at => (p_ledger ->> 'occurred_at')::timestamptz,
        p_note => coalesce(p_ledger ->> 'note', ''),
        p_account_id => (p_ledger ->> 'account_id')::uuid,
        p_expense_id => p_expense_id
      );
    elsif p_ledger ->> 'type' = 'budget' then
      perform private.ledger_insert_row(
        'public.budget_transactions',
        coalesce(p_ledger -> 'row', '{}'::jsonb)
          || jsonb_build_object('user_id', p_user_id, 'expense_id', p_expense_id, 'amount', v_exp.amount)
      );
    else
      raise exception 'Unknown ledger type';
    end if;
  end if;

  return to_jsonb(v_exp);
end;
$$;

revoke all on function public.expense_change_account_with_ledger(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.expense_change_account_with_ledger(uuid, uuid, uuid, jsonb) to authenticated, service_role;
