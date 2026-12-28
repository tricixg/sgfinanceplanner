-- 109: Log the conversion fee as an expense, in the same transaction as the conversion.
--
-- * miles_activity.fee_expense_id: the expense holding the fee (null = none logged, or the
--   expense was deleted since).
-- * miles_convert_with_fee: miles_convert (108) + the fee expense and its card ledger row
--   (expense_create_with_ledger), all or nothing.
-- * miles_undo_activity also removes the fee expense and its ledger row.
--
-- Run after 108. Add-only and idempotent: safe to re-run. Run it before deploying the app
-- code that logs the fee.
-- Rollback: Code rollback needs no SQL; old code ignores the new column and function, and its
-- Undo still removes a fee expense logged by the new code.

alter table public.miles_activity
  add column if not exists fee_expense_id uuid references public.expenses (id) on delete set null;

create index if not exists miles_activity_fee_expense_idx
  on public.miles_activity (fee_expense_id) where fee_expense_id is not null;

-- p_expense: expenses columns; the amount is always p_fee.
-- p_ledger : as in expense_create_with_ledger; a card row's amount is always p_fee.
create or replace function public.miles_convert_with_fee(
  p_user_id uuid,
  p_program text,
  p_month date,
  p_points numeric,
  p_fee numeric,
  p_expense jsonb,
  p_ledger jsonb,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_fee numeric := round(p_fee, 2);
  v_result jsonb;
  v_expense jsonb;
  v_ledger jsonb := p_ledger;
  v_act miles_activity%rowtype;
begin
  if v_fee is null or v_fee <= 0 then
    raise exception 'Enter a conversion fee above 0';
  end if;

  -- Checks the caller, the points and the request key.
  v_result := public.miles_convert(p_user_id, p_program, p_month, p_points, p_client_request_id);
  if (v_result ->> 'replayed')::boolean then
    return v_result;
  end if;

  if v_ledger ->> 'type' = 'budget' then
    v_ledger := jsonb_set(v_ledger, '{row,amount}', to_jsonb(v_fee));
  end if;
  v_expense := public.expense_create_with_ledger(
    p_user_id => p_user_id,
    p_expense => p_expense || jsonb_build_object('amount', v_fee),
    p_ledger => v_ledger
  ) -> 'expense';

  update miles_activity
    set fee = v_fee, fee_expense_id = (v_expense ->> 'id')::uuid
    where id = (v_result -> 'activity' ->> 'id')::uuid and user_id = p_user_id
    returning * into v_act;

  return jsonb_build_object('activity', to_jsonb(v_act), 'replayed', false);
end;
$$;

revoke all on function public.miles_convert_with_fee(uuid, text, date, numeric, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.miles_convert_with_fee(uuid, text, date, numeric, numeric, jsonb, jsonb, text)
  to authenticated, service_role;

-- As 078, plus the fee expense.
create or replace function public.miles_undo_activity(
  p_user_id uuid,
  p_activity_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_act miles_activity%rowtype;
  v_used numeric;
begin
  perform private.ledger_assert_caller(p_user_id);
  select * into v_act from miles_activity where id = p_activity_id and user_id = p_user_id for update;
  if not found then
    raise exception 'Activity not found';
  end if;
  perform private.miles_lock(p_user_id, v_act.program);
  if v_act.kind = 'convert' then
    perform private.miles_lock(p_user_id, 'krisflyer');
  end if;

  if v_act.kind = 'convert' and v_act.created_lot_id is not null then
    select used into v_used from miles_lots where id = v_act.created_lot_id for update;
    if coalesce(v_used, 0) > 0 then
      raise exception 'Some of these miles went into a redemption. Undo that redemption first.';
    end if;
    delete from miles_lots where id = v_act.created_lot_id;
  end if;

  update miles_lots l
    set used = greatest(0, l.used - al.amount), updated_at = now()
    from miles_activity_lots al
    where al.activity_id = v_act.id and l.id = al.lot_id;

  delete from miles_activity where id = v_act.id;

  if v_act.fee_expense_id is not null then
    perform public.expense_delete_with_ledger(p_user_id, v_act.fee_expense_id);
  end if;

  perform private.ledger_audit_append(p_user_id, 'miles.' || v_act.kind || '.undo', 'miles_activity', v_act.id,
    v_act.amount, null, null, jsonb_build_object('program', v_act.program));

  return jsonb_build_object('undone', v_act.id);
end;
$$;
