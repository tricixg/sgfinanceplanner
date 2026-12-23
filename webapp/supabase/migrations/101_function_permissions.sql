-- 101: Functions used by access rules and triggers are callable only by the roles that need them.
--
-- Run after 100_transaction_delete_with_reimbursements.sql. Idempotent: safe to re-run.
-- Rollback: grant execute on each function below to public.

-- Access rules call these as the signed-in user, so that role keeps them.
revoke all on function public.is_household_member(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated, service_role;

revoke all on function public.my_household_id() from public, anon;
grant execute on function public.my_household_id() to authenticated, service_role;

-- Trigger only. A trigger runs without the writer needing execute.
revoke all on function public.enforce_household_member_limit() from public, anon, authenticated;
