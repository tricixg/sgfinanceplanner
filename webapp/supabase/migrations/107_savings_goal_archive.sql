-- 107: Archive for savings goals, so a finished goal can be put away without deleting it.
-- An archived goal keeps its saved amount and transaction history; it is only left out of
-- the active goals, the monthly savings plan (from the archive month on) and goal pickers.
--
-- Run after 106. Add-only and idempotent: safe to re-run. Run it before deploying the
-- app code that saves the date.
-- Rollback: Code rollback needs no SQL; old code ignores the column (archived goals show as
-- active again).

alter table public.savings_goals add column if not exists archived_on date;
