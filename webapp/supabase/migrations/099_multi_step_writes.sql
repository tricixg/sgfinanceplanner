-- 099: Multi-step writes in one transaction (DATA-07).
--
-- Each of these used to be several PostgREST calls; a failure part-way left
-- half the change behind.
--
-- * travel_expense_split_save — replace an expense's split (header + shares).
--   Before: delete the shares, then insert the new ones; a refused insert
--   left the expense with no shares.
-- * household_unlink_partner — dissolve a paired household: clear goal links,
--   delete the shared ledger, pools and shared goals, cancel invites, delete
--   the household and give each member a new solo household. Before: eight
--   steps; a failure could leave members with no household or a household
--   with no pools. Called with the service role (as before), so the caller's
--   membership is checked here.
-- * tax_income_extras_save — replace a year's extra income lines. Before:
--   delete the year's lines, then insert; a refused insert lost them.
-- * reimbursement_record — the reimbursement's cash deposit or card credit row
--   plus its benefit claim, with an optional idempotency key so a retried
--   request records it once. Paying down a card statement with it stays a
--   separate step (card statement code, migration 096); if that step fails
--   the app deletes this reimbursement again.
--
-- SECURITY INVOKER (RLS applies). Requires 070 and 073. Idempotent.

alter table public.budget_transactions
  add column if not exists client_request_id text;

do $$ begin
  alter table public.budget_transactions
    add constraint budget_transactions_client_request_id_len
    check (client_request_id is null or char_length(client_request_id) between 1 and 100);
exception when duplicate_object then null;
end $$;

create unique index if not exists budget_transactions_user_client_request_idx
  on public.budget_transactions (user_id, client_request_id)
  where client_request_id is not null;

-- ---------------------------------------------------------------------------
-- p_split: null to remove the split, or
--   {"paid_by_companion_id": uuid|null, "shares": [{"companion_id": uuid|null, "share_amount": n}, ...]}
create or replace function public.travel_expense_split_save(
  p_user_id uuid,
  p_trip_id uuid,
  p_expense_id uuid,
  p_split jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_share jsonb;
begin
  perform private.ledger_assert_caller(p_user_id);

  perform 1 from expenses where id = p_expense_id and user_id = p_user_id for update;
  if not found then
    raise exception 'Expense not found';
  end if;

  delete from travel_expense_split_shares where expense_id = p_expense_id and user_id = p_user_id;

  if p_split is null or jsonb_typeof(p_split) = 'null' then
    delete from travel_expense_splits where expense_id = p_expense_id and user_id = p_user_id;
    return;
  end if;

  insert into travel_expense_splits (expense_id, user_id, trip_id, paid_by_companion_id, updated_at)
  values (p_expense_id, p_user_id, p_trip_id, (p_split ->> 'paid_by_companion_id')::uuid, now())
  on conflict (expense_id) do update
    set trip_id = excluded.trip_id,
        paid_by_companion_id = excluded.paid_by_companion_id,
        updated_at = now()
    where travel_expense_splits.user_id = p_user_id;
  if not found then
    raise exception 'Expense not found';
  end if;

  for v_share in select * from jsonb_array_elements(coalesce(p_split -> 'shares', '[]'::jsonb))
  loop
    insert into travel_expense_split_shares (expense_id, user_id, companion_id, share_amount, updated_at)
    values (
      p_expense_id,
      p_user_id,
      (v_share ->> 'companion_id')::uuid,
      round((v_share ->> 'share_amount')::numeric, 2),
      now()
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
create or replace function public.household_unlink_partner(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_household uuid;
  v_members uuid[];
  v_member uuid;
  v_new uuid;
  v_pools integer;
  v_goals integer;
  v_txs integer;
begin
  perform private.ledger_assert_caller(p_user_id);

  select household_id into v_household from household_members where user_id = p_user_id;
  if v_household is null then
    raise exception 'Not in a household';
  end if;

  -- Lock the household so a concurrent unlink or invite accept waits.
  perform 1 from households where id = v_household for update;

  select array_agg(user_id order by user_id) into v_members
    from household_members where household_id = v_household;
  if coalesce(array_length(v_members, 1), 0) <= 1 then
    raise exception 'No partner linked';
  end if;

  update savings_goals set linked_pool_id = null
    where linked_pool_id in (select id from savings_pools where household_id = v_household);

  delete from savings_transactions where household_id = v_household;
  get diagnostics v_txs = row_count;

  delete from savings_pools where household_id = v_household;
  get diagnostics v_pools = row_count;

  delete from savings_goals where household_id = v_household and scope = 'shared';
  get diagnostics v_goals = row_count;

  update partner_invites set status = 'cancelled', responded_at = now()
    where household_id = v_household;

  -- Members go with it (on delete cascade).
  delete from households where id = v_household;

  foreach v_member in array v_members
  loop
    insert into households default values returning id into v_new;
    insert into household_members (household_id, user_id, role) values (v_new, v_member, 'owner');
  end loop;

  return jsonb_build_object(
    'householdId', v_household,
    'memberIds', to_jsonb(v_members),
    'deletedPools', v_pools,
    'deletedSharedGoals', v_goals,
    'deletedPoolTransactions', v_txs
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- p_lines: [{"label", "gross", "employee_cpf"}, ...] in display order.
create or replace function public.tax_income_extras_save(
  p_user_id uuid,
  p_year integer,
  p_lines jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_line jsonb;
  v_i integer := 0;
begin
  perform private.ledger_assert_caller(p_user_id);
  delete from tax_income_extras where user_id = p_user_id and income_year = p_year;
  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb))
  loop
    insert into tax_income_extras (user_id, income_year, label, gross_amount, employee_cpf, sort_order)
    values (
      p_user_id,
      p_year,
      coalesce(v_line ->> 'label', ''),
      coalesce((v_line ->> 'gross')::numeric, 0),
      coalesce((v_line ->> 'employee_cpf')::numeric, 0),
      v_i
    );
    v_i := v_i + 1;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- p_ledger: {"type": "savings", "account_id", "occurred_at", "note", "income_category_id"}
--        or {"type": "budget", "row": {...budget_transactions columns}}
-- p_benefit: null or {"benefit_id", "claimed_at", "note"}
-- Returns {"record_type": "savings"|"budget", "item": row, "replayed": bool}.
create or replace function public.reimbursement_record(
  p_user_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_amount numeric,
  p_ledger jsonb,
  p_benefit jsonb default null,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_amount numeric(14,2) := round(p_amount, 2);
  v_item jsonb;
  v_type text;
  v_row record;
begin
  perform private.ledger_assert_caller(p_user_id);
  if v_amount is null or v_amount <= 0 then
    raise exception 'Valid amount required';
  end if;
  if p_source_type not in ('expense', 'savings', 'budget') then
    raise exception 'Invalid record type';
  end if;

  if p_client_request_id is not null then
    perform private.ledger_idempotency_lock('reimbursement', p_user_id, p_client_request_id);
    select * into v_row from savings_transactions
      where user_id = p_user_id and client_request_id = p_client_request_id;
    if found then
      return jsonb_build_object('record_type', 'savings', 'item', to_jsonb(v_row), 'replayed', true);
    end if;
    select * into v_row from budget_transactions
      where user_id = p_user_id and client_request_id = p_client_request_id;
    if found then
      return jsonb_build_object('record_type', 'budget', 'item', to_jsonb(v_row), 'replayed', true);
    end if;
  end if;

  if p_ledger ->> 'type' = 'savings' then
    v_type := 'savings';
    v_item := public.ledger_apply_savings_transaction(
      p_user_id => p_user_id,
      p_amount => v_amount,
      p_kind => 'deposit',
      p_occurred_at => (p_ledger ->> 'occurred_at')::timestamptz,
      p_note => coalesce(p_ledger ->> 'note', ''),
      p_account_id => (p_ledger ->> 'account_id')::uuid,
      p_income_category_id => (p_ledger ->> 'income_category_id')::uuid,
      p_source_record_type => p_source_type,
      p_source_record_id => p_source_id,
      p_client_request_id => p_client_request_id
    ) -> 'transaction';
  elsif p_ledger ->> 'type' = 'budget' then
    v_type := 'budget';
    v_item := private.ledger_insert_row(
      'public.budget_transactions',
      coalesce(p_ledger -> 'row', '{}'::jsonb)
        || jsonb_build_object(
          'user_id', p_user_id,
          'amount', v_amount,
          'transaction_type', 'income',
          'source_record_type', p_source_type,
          'source_record_id', p_source_id,
          'client_request_id', p_client_request_id
        )
    );
  else
    raise exception 'Unknown ledger type';
  end if;

  if p_benefit is not null and jsonb_typeof(p_benefit) <> 'null' then
    insert into benefit_claims (
      user_id, benefit_id, amount, claimed_at, note, source_record_type, source_record_id
    ) values (
      p_user_id,
      (p_benefit ->> 'benefit_id')::uuid,
      v_amount,
      coalesce((p_benefit ->> 'claimed_at')::date, current_date),
      coalesce(p_benefit ->> 'note', ''),
      v_type,
      (v_item ->> 'id')::uuid
    );
  end if;

  return jsonb_build_object('record_type', v_type, 'item', v_item, 'replayed', false);
end;
$$;

revoke all on function public.travel_expense_split_save(uuid, uuid, uuid, jsonb) from public, anon;
revoke all on function public.household_unlink_partner(uuid) from public, anon, authenticated;
revoke all on function public.tax_income_extras_save(uuid, integer, jsonb) from public, anon;
revoke all on function public.reimbursement_record(uuid, text, uuid, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.travel_expense_split_save(uuid, uuid, uuid, jsonb) to authenticated, service_role;
-- Unlink deletes the partner's household rows too, which RLS doesn't allow a
-- signed-in user to do; the app calls it with the service role, as before.
grant execute on function public.household_unlink_partner(uuid) to service_role;
grant execute on function public.tax_income_extras_save(uuid, integer, jsonb) to authenticated, service_role;
grant execute on function public.reimbursement_record(uuid, text, uuid, numeric, jsonb, jsonb, text) to authenticated, service_role;
