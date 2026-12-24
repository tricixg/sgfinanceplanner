-- Backup manifest: one line per table, used to prove a restore is complete.
--
-- Output (tab separated, sorted):  kind  name  value
--   rows      public.<table>   row count
--   checksum  public.<table>   md5 of every row's text, in a fixed order
--   rows      auth.users       row count (sign-in accounts)
--   sum       <table>.<col>    total of a money column, for a human sanity check
--
-- Read-only. It never prints row contents, only counts, totals and hashes. The
-- "sum" lines are real money totals: never print them in CI, its logs are
-- public. Run with: psql -X -At -F $'\t' -f manifest.sql

\set ON_ERROR_STOP 1
\set QUIET 1
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set intervalstyle = 'postgres';
set extra_float_digits = 1;
set statement_timeout = '5min';

select string_agg(q, E'\nunion all\n') || E'\norder by 1, 2'
from (
  -- Every table in public: count and checksum.
  select format(
    $f$select 'rows', %1$L, count(*)::text from %2$I.%3$I
       union all
       select 'checksum', %1$L, md5(coalesce(string_agg(t::text, E'\n' order by t::text), '')) from %2$I.%3$I t$f$,
    n.nspname || '.' || c.relname, n.nspname, c.relname
  ) as q
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
  union all
  select $f$select 'rows', 'auth.users', count(*)::text from auth.users$f$
  union all
  -- Money totals, only where the column exists.
  select format(
    $f$select 'sum', %1$L, coalesce(sum(%2$I), 0)::text from public.%3$I$f$,
    col.table_name || '.' || col.column_name, col.column_name, col.table_name
  )
  from information_schema.columns col
  where col.table_schema = 'public'
    and (col.table_name, col.column_name) in (
      ('user_savings_accounts', 'balance'),
      ('loans', 'outstanding'),
      ('other_loans', 'outstanding'),
      ('card_statements', 'amount_paid')
    )
) parts
\gexec
