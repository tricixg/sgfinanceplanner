#!/usr/bin/env bash
# Restore an encrypted backup made by backup.sh, then prove it is complete.
#
#   restore.sh <backup.tar.gz.age | s3://bucket/key> <target-db-url>
#   restore.sh --verify <backup.tar.gz.age | s3://bucket/key> <target-db-url>
#
# Needs BACKUP_AGE_IDENTITY_FILE: the path to the age PRIVATE key file.
# For an s3:// source it also needs BACKUP_S3_ENDPOINT and AWS_* credentials.
#
# Safety: it refuses a target whose public schema already has tables, so it
# can't be pointed at the live database by mistake. Restore into a NEW, empty
# Supabase project (or a local `supabase start`), check it, then switch over.
# Set RESTORE_INTO_NON_EMPTY=yes only if you really mean to overwrite.
#
# The restore follows Supabase's documented CLI restore: roles, schema, then
# data with triggers off, all in one transaction. Afterwards it recomputes the
# manifest on the target and compares every table's row count and checksum.
# It prints names and counts, never row contents. Money totals are shown only on
# your own computer: GitHub's logs for this repository are public.

set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "restore: $*" >&2; exit 1; }

verify_only=no
if [[ "${1:-}" == "--verify" ]]; then verify_only=yes; shift; fi
[[ $# -eq 2 ]] || die "usage: restore.sh [--verify] <backup.tar.gz.age | s3://bucket/key> <target-db-url>"
source_ref="$1"
target="$2"

[[ -n "${BACKUP_AGE_IDENTITY_FILE:-}" && -r "$BACKUP_AGE_IDENTITY_FILE" ]] \
  || die "set BACKUP_AGE_IDENTITY_FILE to the readable path of the age private key"
for tool in psql age tar gzip; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done

if [[ -n "${GITHUB_ACTIONS:-}" && "$target" =~ ^postgres(ql)?://[^:/@]+:([^@]+)@ ]]; then
  echo "::add-mask::${BASH_REMATCH[2]}"
fi

base=/dev/shm
[[ -d "$base" && -w "$base" ]] || base="${TMPDIR:-/tmp}"
work="$(mktemp -d "$base/sgf-restore.XXXXXX")"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

if [[ "$source_ref" == s3://* ]]; then
  [[ -n "${BACKUP_S3_ENDPOINT:-}" ]] || die "BACKUP_S3_ENDPOINT is not set"
  aws s3 cp "$source_ref" "$work/backup.age" --endpoint-url "$BACKUP_S3_ENDPOINT" --only-show-errors --no-progress
else
  [[ -r "$source_ref" ]] || die "cannot read $source_ref"
  cp "$source_ref" "$work/backup.age"
fi

age -d -i "$BACKUP_AGE_IDENTITY_FILE" "$work/backup.age" | tar -xzf - -C "$work" \
  || die "could not decrypt (wrong key?) or unpack the backup"
rm -f "$work/backup.age"
for f in meta.txt manifest.tsv roles.sql schema.sql data.sql; do
  [[ -f "$work/$f" ]] || die "backup is missing $f"
done
grep -qx 'format=sgfinance-backup/1' "$work/meta.txt" || die "unknown backup format"
echo "restore: backup details:"
sed 's/^/  /' "$work/meta.txt"

psql_t() { psql "$target" -X -v ON_ERROR_STOP=1 "$@"; }

if [[ "$verify_only" == no ]]; then
  existing=$(psql_t -At -c "select count(*) from pg_tables where schemaname = 'public'")
  if [[ "$existing" != 0 && "${RESTORE_INTO_NON_EMPTY:-}" != yes ]]; then
    die "target already has $existing public tables; use a new empty project (or set RESTORE_INTO_NON_EMPTY=yes)"
  fi
  started=$(date -u +%s)
  echo "restore: restoring roles, schema and data in one transaction…"
  psql_t -q --single-transaction \
    --file "$work/roles.sql" \
    --file "$work/schema.sql" \
    --command 'SET session_replication_role = replica' \
    --file "$work/data.sql" >/dev/null
  echo "restore: restored in $(( $(date -u +%s) - started ))s"
fi

echo "restore: comparing every table with the backup's manifest…"
psql_t -At -F $'\t' -f "$here/manifest.sql" | LC_ALL=C sort > "$work/manifest.target"
if cmp -s "$work/manifest.tsv" "$work/manifest.target"; then
  tables=$(grep -c $'^rows\tpublic\\.' "$work/manifest.tsv" || true)
  echo "restore: PASS, all $tables public tables match (row counts and checksums)"
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "  money totals match (not shown, this log is public)"
  else
    grep -E $'^(sum|rows\tauth)' "$work/manifest.tsv" | sed 's/^/  /'
  fi
  exit 0
fi

echo "restore: FAIL, these lines differ (expected from backup | found in target):" >&2
LC_ALL=C join -t $'\t' -a 1 -a 2 -e MISSING -o 0,1.2,2.2 \
  <(awk -F'\t' '{print $1":"$2"\t"$3}' "$work/manifest.tsv" | LC_ALL=C sort) \
  <(awk -F'\t' '{print $1":"$2"\t"$3}' "$work/manifest.target" | LC_ALL=C sort) \
  | awk -F'\t' -v public_log="${GITHUB_ACTIONS:-}" '$2 != $3 {
      if (public_log != "" && $1 ~ /^sum:/) print "  " $1 "  differs (amounts not shown, this log is public)"
      else print "  " $1 "  " $2 " | " $3
    }' >&2
exit 1
