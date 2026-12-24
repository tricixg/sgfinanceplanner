#!/usr/bin/env bash
# End-to-end test of backup.sh, restore.sh and drill.sh with made-up data.
# No secrets and no live database: a throwaway local Supabase stack gets every
# migration and a few fake rows, is backed up with a throwaway key, and the
# backup is restored into a second fresh stack and checked table by table.
#
# Needs Docker, the Supabase CLI, psql and age. Run from anywhere:
#   webapp/supabase/backup/test-roundtrip.sh

set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
migrations="$here/../migrations"
supabase_bin="${SUPABASE_BIN:-supabase}"

tmp="$(mktemp -d "${TMPDIR:-/tmp}/sgf-roundtrip.XXXXXX")"
mkdir -p "$tmp/stack" "$tmp/out"
cleanup() {
  (cd "$tmp/stack" && "$supabase_bin" stop --no-backup >/dev/null 2>&1) || true
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "test: starting a source stack and applying every migration…"
(
  cd "$tmp/stack"
  "$supabase_bin" init --yes >/dev/null 2>&1
  "$supabase_bin" start \
    -x realtime,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor \
    >/dev/null 2>&1
)
db="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
while IFS= read -r f; do
  psql "$db" -X -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null
done < <(find "$migrations" -maxdepth 1 -name '*.sql' | LC_ALL=C sort)

psql "$db" -X -q -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'authenticated', 'authenticated',
        'roundtrip@example.invalid', 'x', now(), now(), now(), '{}', '{}');
insert into storage.buckets (id, name) values ('roundtrip', 'roundtrip');
insert into user_savings_accounts (user_id, name, balance, notes)
select '11111111-1111-1111-1111-111111111111', 'Account ' || g, g * 10.25, E'tab\tand "quotes" and \\ backslash'
from generate_series(1, 200) g;
insert into loans (user_id, name, outstanding, monthly)
values ('11111111-1111-1111-1111-111111111111', 'Loan', 5000, 250);
insert into other_loans (user_id, name, outstanding)
values ('11111111-1111-1111-1111-111111111111', 'Balance transfer', 300);
SQL

age-keygen -o "$tmp/key.txt" 2>/dev/null
echo "test: backing up…"
SUPABASE_DB_URL="$db" \
BACKUP_AGE_RECIPIENT="$(age-keygen -y "$tmp/key.txt")" \
BACKUP_OUTPUT_DIR="$tmp/out" \
  "$here/backup.sh"

backup_file="$(ls "$tmp/out"/*.tar.gz.age)"
found=$(age -d -i "$tmp/key.txt" "$backup_file" | tar -xzOf - data.sql | grep -c 'roundtrip@example.invalid' || true)
if [[ "$found" -ge 1 ]]; then
  echo "test: backup decrypts and holds the test user"
else
  echo "test: FAIL, backup does not hold the test user" >&2; exit 1
fi
if grep -aq 'roundtrip@example.invalid' "$backup_file"; then
  echo "test: FAIL, the backup file is not encrypted" >&2; exit 1
fi

(cd "$tmp/stack" && "$supabase_bin" stop --no-backup >/dev/null 2>&1)

echo "test: restoring into a fresh stack…"
BACKUP_AGE_IDENTITY_FILE="$tmp/key.txt" GITHUB_ACTIONS=true "$here/drill.sh" "$backup_file" 2>&1 | tee "$tmp/drill.log"
if grep -Eq '^ *sum[[:space:]:].*[0-9]' "$tmp/drill.log"; then
  echo "test: FAIL, the drill printed money totals, which would be public in GitHub's logs" >&2; exit 1
fi
echo "test: PASS"
