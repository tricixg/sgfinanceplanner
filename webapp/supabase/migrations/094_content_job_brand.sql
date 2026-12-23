-- 094: Brand on a content job, so /content can add up earnings per brand across jobs with
-- different names. Empty = the job's own name is used.
--
-- Run after 093_content_commissions.sql. Idempotent.

alter table public.content_jobs add column if not exists brand text not null default '';
