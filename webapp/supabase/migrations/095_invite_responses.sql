-- 095: Invitees respond to a partner invite only through functions: accept_partner_invite()
-- (066) and decline_partner_invite() (below). They no longer write partner_invites directly.
--
-- Run after 094_content_job_brand.sql. Idempotent: safe to re-run.

create or replace function public.decline_partner_invite(invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  my_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  update public.partner_invites pi
    set status = 'declined', responded_at = now()
    where pi.id = invite_id
      and pi.status = 'pending'
      and my_email <> ''
      and lower(pi.invitee_email) = my_email;

  if not found then
    raise exception 'invite_not_found' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.decline_partner_invite(uuid) from public, anon;
grant execute on function public.decline_partner_invite(uuid) to authenticated;

drop policy if exists "Invitee can respond to pending" on public.partner_invites;
