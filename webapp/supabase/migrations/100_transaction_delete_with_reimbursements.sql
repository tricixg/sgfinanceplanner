-- 100: Delete a transaction and its reimbursements in one transaction (DATA-07
-- follow-up).
--
-- Deleting an expense, card row or cash row from Transactions first removed
-- each reimbursement linked to it (benefit claim, card statement credit,
-- ledger row and balance), one call at a time, and then the transaction
-- itself. A failure part-way left some reimbursements gone and others, or the
-- transaction, still there.
--
-- transaction_delete_with_reimbursements does all of that for an expense or a
-- card row in one transaction. For a cash row it removes the reimbursements;
-- the app then deletes the cash row itself as before (a card payment's cash
-- row has its own undo, migration 096).
--
-- p_credit_interest: {"<card_statement_credits.id>": interest, ...} computed by
-- the app for each statement credit being reversed, as card_statement_reverse_credit
-- expects (096).
--
-- Returns {"reimbursements": [deleted savings rows]} so the app can update
-- travel settlements that matched those deposits.
--
-- SECURITY INVOKER (RLS applies). Requires 070, 076, 096, 098. Idempotent.
-- Add-only: one new function, no table changes.
-- Rollback: drop function public.transaction_delete_with_reimbursements(uuid, text, uuid, jsonb);

create or replace function public.transaction_delete_with_reimbursements(
  p_user_id uuid,
  p_record_type text,
  p_record_id uuid,
  p_credit_interest jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_tx savings_transactions%rowtype;
  v_bt budget_transactions%rowtype;
  v_credit card_statement_credits%rowtype;
  v_deleted jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  perform private.ledger_assert_caller(p_user_id);
  if p_record_type not in ('expense', 'savings', 'budget') then
    raise exception 'Invalid record type';
  end if;

  -- The transaction must exist (and be the caller's) before anything changes.
  if p_record_type = 'expense' then
    perform 1 from expenses where id = p_record_id and user_id = p_user_id for update;
  elsif p_record_type = 'budget' then
    perform 1 from budget_transactions where id = p_record_id and user_id = p_user_id for update;
  else
    perform 1 from savings_transactions where id = p_record_id and user_id = p_user_id for update;
  end if;
  if not found then
    raise exception 'Not found';
  end if;

  -- Reimbursements paid into cash.
  for v_tx in
    select * from savings_transactions
      where user_id = p_user_id and source_record_type = p_record_type and source_record_id = p_record_id
      order by created_at, id
      for update
  loop
    delete from benefit_claims
      where user_id = p_user_id and source_record_type = 'savings' and source_record_id = v_tx.id;
    for v_credit in
      select * from card_statement_credits
        where user_id = p_user_id and source_record_type = 'savings' and source_record_id = v_tx.id
        order by created_at, id
    loop
      perform public.card_statement_reverse_credit(
        p_user_id, v_credit.id, (p_credit_interest ->> v_credit.id::text)::numeric
      );
    end loop;
    perform public.ledger_delete_savings_transaction(p_user_id, v_tx.id);
    v_deleted := v_deleted || jsonb_build_array(to_jsonb(v_tx));
  end loop;

  -- Reimbursements credited to a card.
  for v_bt in
    select * from budget_transactions
      where user_id = p_user_id and source_record_type = p_record_type and source_record_id = p_record_id
      order by created_at, id
      for update
  loop
    delete from benefit_claims
      where user_id = p_user_id and source_record_type = 'budget' and source_record_id = v_bt.id;
    for v_credit in
      select * from card_statement_credits
        where user_id = p_user_id and source_record_type = 'budget' and source_record_id = v_bt.id
        order by created_at, id
    loop
      perform public.card_statement_reverse_credit(
        p_user_id, v_credit.id, (p_credit_interest ->> v_credit.id::text)::numeric
      );
    end loop;
    delete from budget_transactions where id = v_bt.id and user_id = p_user_id;
  end loop;

  -- The transaction itself.
  if p_record_type = 'expense' then
    v_result := public.expense_delete_with_ledger(p_user_id, p_record_id, true, true);
    if v_result is null then
      raise exception 'Not found';
    end if;
    return jsonb_build_object('reimbursements', v_deleted, 'expense', v_result -> 'expense');
  elsif p_record_type = 'budget' then
    delete from benefit_claims
      where user_id = p_user_id and source_record_type = 'budget' and source_record_id = p_record_id;
    delete from budget_transactions where id = p_record_id and user_id = p_user_id;
  end if;

  return jsonb_build_object('reimbursements', v_deleted);
end;
$$;

revoke all on function public.transaction_delete_with_reimbursements(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.transaction_delete_with_reimbursements(uuid, text, uuid, jsonb) to authenticated, service_role;
