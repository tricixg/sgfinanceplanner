-- 104: Non-destructive "hide" for holdings, like credit cards, accounts and funds (050).
-- A holding with dividends can't be deleted (migration 103 keeps its dividends), so the
-- Holdings edit list offers Hide / Unhide for it instead. Hidden holdings still count
-- toward totals; they are only left out of the holdings list.
--
-- Run after 103. Add-only and idempotent: safe to re-run. Run it before deploying the
-- app code that saves the flag.
-- Rollback: alter table holdings drop column if exists hidden;

alter table holdings add column if not exists hidden boolean not null default false;
