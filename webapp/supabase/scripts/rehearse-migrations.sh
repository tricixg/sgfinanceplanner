#!/usr/bin/env bash
# Rehearse pending migrations on a COPY of the database before running them on the live one (OPS-02).
#
#   REHEARSAL_DB_URL=postgres://...  supabase/scripts/rehearse-migrations.sh <backup.sql> <first-pending-number>
#
# It restores <backup.sql> (a plain-SQL dump) into the empty database at REHEARSAL_DB_URL,
# applies every migration numbered <first-pending-number> and up, in order, each in one
# transaction, then applies them a second time (they must be re-runnable), and compares
# row counts per table before and after (a migration must not lose rows).
#
# Options (environment variables):
#   REHEARSAL_DB_URL  required. A scratch database that holds no tables yet. NEVER the live one.
#   SUPABASE_DB_URL   if set, the script refuses to run when REHEARSAL_DB_URL is the same.
#   REHEARSAL_SHIM=1  load supabase/tests/supabase-shim.sql first: for a plain Postgres target
#                     and a backup of the public schema only (not for a Supabase project).
#
# Full procedure: documentation/13-database-changes-and-rollback.md
set -euo pipefail

usage() { echo "usage: REHEARSAL_DB_URL=... $0 <backup.sql> <first-pending-number>" >&2; exit 2; }
[[ $# -eq 2 ]] || usage
backup="$1"
first="$2"
[[ -f "$backup" ]] || { echo "backup file not found: $backup" >&2; exit 2; }
[[ "$first" =~ ^[0-9]{1,3}$ ]] || usage
first=$((10#$first))

: "${REHEARSAL_DB_URL:?set REHEARSAL_DB_URL to an empty scratch database}"
if [[ -n "${SUPABASE_DB_URL:-}" && "$REHEARSAL_DB_URL" == "$SUPABASE_DB_URL" ]]; then
  echo "REHEARSAL_DB_URL is the live database (same as SUPABASE_DB_URL). Refusing." >&2
  exit 2
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
migrations="$here/../migrations"
shim="$here/../tests/supabase-shim.sql"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
db=(psql "$REHEARSAL_DB_URL" -X -q -v ON_ERROR_STOP=1)

existing=$("${db[@]}" -tAc "select count(*) from information_schema.tables where table_schema = 'public'")
if [[ "$existing" != "0" ]]; then
  echo "The rehearsal database already has $existing tables in public. Use an empty one. Refusing." >&2
  exit 2
fi

pending=()
for f in "$migrations"/[0-9][0-9][0-9]_*.sql; do
  n=$((10#$(basename "$f" | cut -c1-3)))
  (( n >= first )) && pending+=("$f")
done
(( ${#pending[@]} > 0 )) || { echo "No migrations numbered $first or higher." >&2; exit 2; }

# Row count of every table in public, one "table<TAB>count" line each.
counts() {
  "${db[@]}" -tA -F $'\t' <<'SQL'
select format('select %L, count(*) from public.%I', table_name, table_name)
  from information_schema.tables
 where table_schema = 'public' and table_type = 'BASE TABLE'
 order by table_name
\gexec
SQL
}

if [[ "${REHEARSAL_SHIM:-}" == "1" ]]; then
  echo "== Loading the Supabase stand-in (plain Postgres target)"
  "${db[@]}" -f "$shim"
fi

echo "== Restoring $(basename "$backup") into the copy"
# A dump of the public schema starts with CREATE SCHEMA public, which every target already has.
sed '/^CREATE SCHEMA public;$/d' "$backup" | "${db[@]}" >/dev/null
before="$(counts)"
echo "   $(wc -l <<<"$before" | tr -d ' ') tables restored"

echo "== Applying ${#pending[@]} pending migration(s)"
for f in "${pending[@]}"; do
  echo "   $(basename "$f")"
  "${db[@]}" -1 -f "$f" >/dev/null
done

echo "== Applying them again (must be re-runnable)"
for f in "${pending[@]}"; do
  "${db[@]}" -1 -f "$f" >/dev/null
done

after="$(counts)"
lost=0
while IFS=$'\t' read -r table n; do
  [[ -z "$table" ]] && continue
  m=$(awk -F '\t' -v t="$table" '$1 == t { print $2 }' <<<"$after")
  if [[ -z "$m" ]]; then
    echo "   LOST TABLE: $table ($n rows before)"; lost=1
  elif (( m < n )); then
    echo "   LOST ROWS: $table had $n rows, now $m"; lost=1
  fi
done <<<"$before"

if (( lost )); then
  echo "== Rehearsal FAILED: the migrations removed data. Do not run them on the live database." >&2
  exit 1
fi
echo "== Rehearsal passed: migrations applied twice and no table lost rows."
echo "   Next: point a local build of the CURRENT live code at this copy and check the main pages"
echo "   still work (that is the code-rollback check), then do the same with the new code."
