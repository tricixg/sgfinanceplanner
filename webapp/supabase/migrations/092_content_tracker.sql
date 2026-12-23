-- 092: Content tracker (/content): brand jobs, their videos and the payouts for them.
--
-- * content_jobs: one brand job. `stage` is the single status. Overdue is worked out from
--   the dates, never stored. `fee` is in `currency` (some clients pay in USD).
-- * content_payouts: money received, always in SGD. One payout can cover several jobs
--   (content_jobs.payout_id). It either created its income deposit (created_deposit) or
--   links one that was already in the app. Deleting a payout makes its jobs unpaid again.
-- * content_jobs.received marks a job paid with no payout record (paid before the app).
-- * notion_page_id lets the one-off Notion import be re-run without duplicates.
--
-- Run after 091_expense_payment_channel.sql. Idempotent.

create table if not exists public.content_payouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  received_on date not null,
  amount numeric(12, 2) not null check (amount > 0),
  created_deposit boolean not null default true,
  -- Null when the deposit was later deleted from transaction history.
  savings_transaction_id uuid unique references public.savings_transactions (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists content_payouts_user_received_idx
  on public.content_payouts (user_id, received_on desc);

create table if not exists public.content_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (name <> ''),
  stage text not null default 'todo'
    check (stage in ('kiv', 'waiting', 'todo', 'filmed', 'edited', 'posted', 'done', 'cancelled')),
  platforms text[] not null default '{}'
    check (platforms <@ array['tiktok', 'insta_story', 'insta_post', 'insta_reel']),
  pay_type text not null default 'paid' check (pay_type in ('paid', 'barter')),
  fee numeric(12, 2) check (fee >= 0),
  currency text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  received boolean not null default false,
  payout_id uuid references public.content_payouts (id) on delete set null,
  filming_on date,
  submission_on date,
  posting_on date,
  insights_on date,
  payment_on date,
  notes text not null default '',
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_jobs_notion_unique unique (user_id, notion_page_id)
);

create index if not exists content_jobs_payout_idx on public.content_jobs (payout_id);

create table if not exists public.content_videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.content_jobs (id) on delete cascade,
  name text not null default '',
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
  video_on date,
  public_on date,
  sort_order int not null default 0,
  notion_page_id text,
  created_at timestamptz not null default now(),
  constraint content_videos_notion_unique unique (user_id, notion_page_id)
);

create index if not exists content_videos_job_idx on public.content_videos (job_id, sort_order);

alter table public.content_payouts enable row level security;
alter table public.content_jobs enable row level security;
alter table public.content_videos enable row level security;

drop policy if exists "Users manage own content payouts" on public.content_payouts;
create policy "Users manage own content payouts"
  on public.content_payouts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users manage own content jobs" on public.content_jobs;
create policy "Users manage own content jobs"
  on public.content_jobs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users manage own content videos" on public.content_videos;
create policy "Users manage own content videos"
  on public.content_videos for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.content_payouts, public.content_jobs, public.content_videos from anon;
grant select, insert, update, delete
  on public.content_payouts, public.content_jobs, public.content_videos to authenticated;
