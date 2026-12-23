-- 089: one Apple Pay ingest key per user.
--
-- The log-expense Edge Function hashes the x-ingest-key header and looks the
-- user up here (service role). Only the SHA-256 hash is stored; the key itself
-- is shown once, on the Me page, when it is created. Requires 088. Idempotent.

create table if not exists public.apple_pay_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.apple_pay_keys enable row level security;

drop policy if exists "Users manage own apple pay key" on public.apple_pay_keys;
create policy "Users manage own apple pay key"
  on public.apple_pay_keys for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.apple_pay_keys from anon;
grant select, insert, update, delete on public.apple_pay_keys to authenticated;
grant select, update on public.apple_pay_keys to service_role;
