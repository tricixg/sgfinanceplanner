-- 115: Link trip expenses to their trip by id.
--
-- * expenses.travel_trip_id: the trip a travel expense belongs to. Until now the app found it by
--   the trip name at the start of the note, so two trips with one name, or "Japan" and
--   "Japan - Spring", shared each other's spending.
-- * Existing travel expenses are linked to the trip their note names. Where several fit: the
--   longest name, then the trip its split was saved on, then the first trip to end on or after
--   the expense's date (during the trip, or booked ahead), then the last to end. The app applies
--   the same rule to expenses with no link (lib/travel/trip-link.ts).
-- * Deleting a trip keeps its expenses and clears their link.
--
-- Run after 114. Add-only and idempotent: safe to re-run. Run it before deploying the app code,
-- which writes the column.
-- Rollback: Code rollback needs no SQL; old code ignores the column and matches by note, which
-- still starts with the trip's name.

alter table public.expenses
  add column if not exists travel_trip_id uuid references public.travel_trips (id) on delete set null;

create index if not exists expenses_travel_trip_idx
  on public.expenses (travel_trip_id)
  where travel_trip_id is not null;

with picked as (
  select distinct on (e.id) e.id, t.id as trip_id
  from public.expenses e
  join public.travel_trips t
    on t.user_id = e.user_id
   and btrim(t.name) <> ''
   and starts_with(e.note, btrim(t.name) || ' - ')
  left join public.budget_lines bl on bl.id = e.budget_line_id
  left join public.travel_expense_splits s on s.expense_id = e.id
  where e.travel_trip_id is null
    and (bl.system_key = 'travel' or e.category = 'Travel')
    and btrim(split_part(substr(e.note, length(btrim(t.name)) + 4), '·', 1)) <> ''
  order by
    e.id,
    length(btrim(t.name)) desc,
    (s.trip_id is not distinct from t.id) desc,
    (t.end_date >= e.spent_at) desc,
    case when t.end_date >= e.spent_at then t.end_date end asc,
    t.end_date desc,
    t.id
)
update public.expenses e
set travel_trip_id = picked.trip_id
from picked
where e.id = picked.id
  and e.travel_trip_id is null;
