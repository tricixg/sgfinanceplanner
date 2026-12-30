-- 114: Fixed keys for the budget categories the app files spending under, so they can be renamed.
--
-- * budget_lines.system_key: 'travel' (trip spending) or 'tax_misc' (balance transfer charges,
--   income tax). Null for every other line. At most one line per user has each key.
-- * Existing lines get their key by name. If a user has several of that name, a spend line wins,
--   then the first in their list.
-- * Trip and fee expenses that only carried the category's name are linked to the line, so a
--   rename carries over to them.
--
-- Run after 113. Add-only and idempotent: safe to re-run. Run it before deploying the app code.
-- Rollback: Code rollback needs no SQL; old code ignores the column. It finds the two categories
-- by name, so one renamed in the meantime has to be renamed back.

alter table public.budget_lines
  add column if not exists system_key text;

alter table public.budget_lines
  drop constraint if exists budget_lines_system_key_check;
alter table public.budget_lines
  add constraint budget_lines_system_key_check check (system_key in ('travel', 'tax_misc'));

create unique index if not exists budget_lines_user_system_key_idx
  on public.budget_lines (user_id, system_key)
  where system_key is not null;

with keys (system_key, name) as (
  values ('travel', 'travel'), ('tax_misc', 'tax & misc fees')
),
picked as (
  select distinct on (bl.user_id, k.system_key) bl.id, k.system_key
  from public.budget_lines bl
  join keys k on k.name = lower(btrim(bl.category))
  where bl.line_type in ('fixed', 'spend')
    and not exists (
      select 1 from public.budget_lines o
      where o.user_id = bl.user_id and o.system_key = k.system_key
    )
  order by bl.user_id, k.system_key, (bl.line_type = 'spend') desc, bl.sort_order, bl.created_at, bl.id
)
update public.budget_lines bl
set system_key = picked.system_key
from picked
where bl.id = picked.id
  and bl.system_key is null;

with keys (system_key, name) as (
  values ('travel', 'travel'), ('tax_misc', 'tax & misc fees')
)
update public.expenses e
set budget_line_id = bl.id
from public.budget_lines bl
join keys k on k.system_key = bl.system_key
where e.user_id = bl.user_id
  and e.budget_line_id is null
  and e.auto_category is null
  and lower(btrim(e.category)) = k.name;
