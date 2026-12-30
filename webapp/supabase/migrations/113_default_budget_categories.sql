-- 113: Default budget categories "Travel" and "Tax & Misc Fees" for existing users.
--
-- Trips are filed under Travel; balance transfer charges, miles conversion fees and income tax
-- default to Tax & Misc Fees. Users who never saved a budget get theirs from the app
-- (lib/budget/seed.ts), so this only covers users with a saved month.
--
-- * A category is added only if the user has no fixed or spend line of that name (any case).
-- * New lines join, at $0, the month that applies now and any later saved month. Earlier months
--   keep the budget they were saved with.
--
-- Run after 112. Add-only. Meant to run once: a re-run adds nothing for users who still have both
-- categories, but adds back one that a user has since deleted.
-- Rollback: Code rollback needs no SQL; these are ordinary budget lines that users can remove.

with defaults (category, ord) as (
  values ('Travel', 0), ('Tax & Misc Fees', 1)
),
source_month as (
  -- Same rule as resolveBudgetMonth: latest month up to now, else the earliest one.
  select bm.user_id,
         coalesce(
           max(bm.month) filter (
             where bm.month <= to_char(now() at time zone 'Asia/Singapore', 'YYYY-MM')
           ),
           min(bm.month)
         ) as month
  from public.budget_months bm
  group by bm.user_id
),
added as (
  insert into public.budget_lines (user_id, category, line_type, sort_order)
  select s.user_id, d.category, 'spend',
         coalesce((select max(bl.sort_order) + 1 from public.budget_lines bl where bl.user_id = s.user_id), 0)
           + d.ord
  from source_month s
  cross join defaults d
  where not exists (
    select 1
    from public.budget_lines bl
    where bl.user_id = s.user_id
      and bl.line_type in ('fixed', 'spend')
      and lower(btrim(bl.category)) = lower(d.category)
  )
  returning id, user_id, sort_order
)
insert into public.budget_line_months (user_id, budget_line_id, month, amount, sort_order)
select a.user_id, a.id, bm.month, 0, a.sort_order
from added a
join source_month s on s.user_id = a.user_id
join public.budget_months bm on bm.user_id = a.user_id and bm.month >= s.month
on conflict (budget_line_id, month) do nothing;
