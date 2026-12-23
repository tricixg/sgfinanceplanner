-- 088: allow entry_source 'apple_pay' on expenses.
--
-- Rows written by the log-expense Edge Function (iPhone Wallet automation →
-- Shortcuts → supabase/functions/log-expense). Widens the check from 029.
-- Idempotent.

alter table public.expenses drop constraint if exists expenses_entry_source_check;

alter table public.expenses add constraint expenses_entry_source_check
  check (entry_source in ('manual', 'telegram', 'recurring', 'apple_pay'));
