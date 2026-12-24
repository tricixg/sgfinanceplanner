#!/usr/bin/env bash
# Restore drill: restore the newest backup into a throwaway local Supabase
# stack and check every table against the backup's manifest.
#
#   drill.sh                       newest backup in the bucket
#   drill.sh <file.tar.gz.age>     a backup file you downloaded
#
# Needs Docker, the Supabase CLI, psql, age and (for the bucket) the aws CLI.
# Env: BACKUP_AGE_IDENTITY_FILE (private key path), and for the bucket
# BACKUP_S3_BUCKET, BACKUP_S3_ENDPOINT, AWS_* credentials, BACKUP_S3_PREFIX.
# BACKUP_MAX_AGE_HOURS (default 36): fail if the newest backup is older.
#
# Nothing here touches the live database. The local stack uses throwaway
# ports and volumes and is stopped and deleted at the end.

set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
supabase_bin="${SUPABASE_BIN:-supabase}"
die() { echo "drill: $*" >&2; exit 1; }

source_ref="${1:-}"
if [[ -z "$source_ref" ]]; then
  for v in BACKUP_S3_BUCKET BACKUP_S3_ENDPOINT; do
    [[ -n "${!v:-}" ]] || die "$v is not set (or pass a backup file)"
  done
  prefix="${BACKUP_S3_PREFIX:-sgfinance}"
  latest=$(aws s3 ls "s3://$BACKUP_S3_BUCKET/$prefix/" --recursive --endpoint-url "$BACKUP_S3_ENDPOINT" \
    | awk '{print $4}' | grep -E '/sgfinance-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.age$' | LC_ALL=C sort | tail -n 1 || true)
  [[ -n "$latest" ]] || die "no backups found under s3://$BACKUP_S3_BUCKET/$prefix/"
  stamp=$(basename "$latest" | sed -E 's/^sgfinance-([0-9]{8})T([0-9]{2})([0-9]{2})([0-9]{2})Z.*/\1 \2:\3:\4/')
  age_hours=$(( ($(date -u +%s) - $(date -u -d "$stamp" +%s)) / 3600 ))
  echo "drill: newest backup is $(basename "$latest"), $age_hours hours old"
  if (( age_hours > ${BACKUP_MAX_AGE_HOURS:-36} )); then
    die "newest backup is older than ${BACKUP_MAX_AGE_HOURS:-36} hours; the daily backup may be failing"
  fi
  source_ref="s3://$BACKUP_S3_BUCKET/$latest"
fi

stack="$(mktemp -d "${TMPDIR:-/tmp}/sgf-drill.XXXXXX")"
stop_stack() {
  (cd "$stack" && "$supabase_bin" stop --no-backup >/dev/null 2>&1) || true
  rm -rf "$stack"
}
trap stop_stack EXIT

echo "drill: starting a throwaway local Supabase database (Postgres 17, auth, storage)…"
(
  cd "$stack"
  "$supabase_bin" init --yes >/dev/null 2>&1
  # Only what the restore needs: the database, auth and storage schemas.
  "$supabase_bin" start \
    -x realtime,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor \
    >/dev/null 2>&1
) || die "could not start the local Supabase stack (is Docker running?)"
target="$(cd "$stack" && "$supabase_bin" status -o env 2>/dev/null | sed -nE 's/^DB_URL="?([^"]*)"?$/\1/p')"
[[ -n "$target" ]] || target="postgresql://postgres:postgres@127.0.0.1:54322/postgres"

started=$(date -u +%s)
"$here/restore.sh" "$source_ref" "$target"
echo "drill: done in $(( $(date -u +%s) - started ))s"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "Restore drill passed for \`$(basename "$source_ref")\`." >> "$GITHUB_STEP_SUMMARY"
fi
