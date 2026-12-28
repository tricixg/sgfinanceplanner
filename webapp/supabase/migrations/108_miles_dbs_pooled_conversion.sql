-- 108: DBS points pool across cards when converting to miles. The 5,000-point block is for
-- DBS as a whole, so Woman's World and Altitude points can make up a block together, for one fee.
--
-- miles_convert accepts the programme 'dbs': points come off the soonest-expiring lots across
-- both cards, so Altitude points (no expiry) are used last. The conversion is stored with
-- program / converted_from = 'dbs'. The per-card programmes still work, for older code.
--
-- Run after 107. Add-only and idempotent: safe to re-run. Run it before deploying the app
-- code that converts from 'dbs'.
-- Rollback: Code rollback needs no SQL; old code keeps converting per card. It labels pooled
-- conversions as KrisFlyer, and can still undo them.

-- Lot programmes that a conversion programme draws from.
create or replace function private.miles_pool_programs(p_program text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case when p_program = 'dbs' then array['dbs_womans_world', 'dbs_altitude'] else array[p_program] end;
$$;

revoke all on function private.miles_pool_programs(text) from public;
grant execute on function private.miles_pool_programs(text) to authenticated, service_role;

create or replace function private.miles_card_rule(p_program text, out ratio int, out block int, out fee numeric)
language plpgsql
immutable
set search_path = ''
as $$
begin
  case p_program
    when 'dbs' then ratio := 2; block := 5000; fee := 27.25;
    when 'dbs_womans_world' then ratio := 2; block := 5000; fee := 27.25;
    when 'dbs_altitude' then ratio := 2; block := 5000; fee := 27.25;
    when 'uob' then ratio := 2; block := 5000; fee := 27;
    else raise exception 'Only card points can be converted';
  end case;
end;
$$;

-- One lock per user + programme. All DBS programmes share a lock, so a pooled conversion
-- can't overlap a change to either card's points.
create or replace function private.miles_lock(p_user_id uuid, p_program text)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'miles:' || p_user_id::text || ':'
        || case when p_program in ('dbs_womans_world', 'dbs_altitude') then 'dbs' else p_program end,
      0)
  );
$$;

-- Points of a programme (or of all the cards in a pool) usable in a given month.
create or replace function private.miles_available(p_user_id uuid, p_program text, p_month date)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(sum(amount - used), 0)
  from miles_lots
  where user_id = p_user_id and program = any (private.miles_pool_programs(p_program)) and amount > used
    and (earned_month is null or earned_month <= p_month)
    and (expiry_month is null or expiry_month >= p_month);
$$;

-- As 078, but draws from every card in the pool.
create or replace function private.miles_take_oldest(
  p_user_id uuid, p_program text, p_month date, p_qty numeric, p_activity_id uuid
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_left numeric := p_qty;
  v_take numeric;
  v_lot miles_lots%rowtype;
begin
  for v_lot in
    select * from miles_lots
    where user_id = p_user_id and program = any (private.miles_pool_programs(p_program)) and amount > used
      and (earned_month is null or earned_month <= p_month)
      and (expiry_month is null or expiry_month >= p_month)
    order by expiry_month nulls last, earned_month nulls first, created_at, id
    for update
  loop
    exit when v_left <= 0;
    v_take := least(v_lot.amount - v_lot.used, v_left);
    update miles_lots set used = used + v_take, updated_at = now() where id = v_lot.id;
    if p_activity_id is not null then
      insert into miles_activity_lots (activity_id, lot_id, user_id, amount)
        values (p_activity_id, v_lot.id, p_user_id, v_take);
    end if;
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then
    raise exception 'Not enough points available';
  end if;
end;
$$;
