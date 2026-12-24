#!/usr/bin/env bash
# Encrypted export of the Supabase database (audit finding BKP-01).
#
# Dumps roles, schema and data with the Supabase CLI (Supabase's documented
# backup format), adds a manifest of row counts and checksums, packs it into
# one tar.gz and encrypts it with `age` to a PUBLIC key before it leaves
# memory. Only the encrypted file is uploaded. Nothing it prints contains data.
#
# The repository is public. Never add `set -x`, `cat`, artifact uploads or
# anything else here that could print or publish the plain dump.
#
# Required:
#   SUPABASE_DB_URL        Session pooler connection string (secret)
#   BACKUP_AGE_RECIPIENT   age public key(s), "age1…", space separated
# Then either upload to S3-compatible storage (Backblaze B2, Cloudflare R2, S3):
#   BACKUP_S3_BUCKET, BACKUP_S3_ENDPOINT,
#   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION
#   BACKUP_S3_PREFIX       optional, default "sgfinance"
# or, for a local run or test, keep the encrypted file in a folder:
#   BACKUP_OUTPUT_DIR
# Optional:
#   SUPABASE_BIN           default "supabase"
#   BACKUP_DUMP_ATTEMPTS   default 3 (retries if data changes mid-dump)

set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
supabase_bin="${SUPABASE_BIN:-supabase}"
attempts="${BACKUP_DUMP_ATTEMPTS:-3}"

die() { echo "backup: $*" >&2; exit 1; }

[[ -n "${SUPABASE_DB_URL:-}" ]] || die "SUPABASE_DB_URL is not set"
[[ -n "${BACKUP_AGE_RECIPIENT:-}" ]] || die "BACKUP_AGE_RECIPIENT is not set"
if [[ -z "${BACKUP_OUTPUT_DIR:-}" ]]; then
  command -v aws >/dev/null || die "aws CLI is not installed"
  for v in BACKUP_S3_BUCKET BACKUP_S3_ENDPOINT AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
    [[ -n "${!v:-}" ]] || die "$v is not set (or set BACKUP_OUTPUT_DIR for a local run)"
  done
fi
recipients=()
for r in $BACKUP_AGE_RECIPIENT; do
  [[ "$r" != age1pq1* ]] || die "BACKUP_AGE_RECIPIENT is a post-quantum key, which the runner's age can't use; make one with: age-keygen -pq=false"
  [[ "$r" == age1* ]] || die "BACKUP_AGE_RECIPIENT must be age public keys (age1…), never a private key"
  recipients+=(-r "$r")
done
for tool in "$supabase_bin" psql age tar gzip; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done

# Hide the database password in GitHub's log even if a tool echoes it.
if [[ -n "${GITHUB_ACTIONS:-}" && "$SUPABASE_DB_URL" =~ ^postgres(ql)?://[^:/@]+:([^@]+)@ ]]; then
  echo "::add-mask::${BASH_REMATCH[2]}"
fi


# Plain files live in RAM where possible and are removed on any exit.
base=/dev/shm
[[ -d "$base" && -w "$base" ]] || base="${TMPDIR:-/tmp}"
work="$(mktemp -d "$base/sgf-backup.XXXXXX")"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

manifest() {
  psql "$SUPABASE_DB_URL" -X -At -F $'\t' -f "$here/manifest.sql" | LC_ALL=C sort
}

dump() {
  local out="$1"; shift
  "$supabase_bin" db dump --remote="$SUPABASE_DB_URL" -f "$work/$out" "$@" >/dev/null 2>"$work/dump.err" || {
    # pg_dump errors name objects, never row data, but keep it to the last lines.
    tail -n 5 "$work/dump.err" >&2
    die "dump of $out failed"
  }
}

started=$(date -u +%s)
stable=no
for ((i = 1; i <= attempts; i++)); do
  manifest > "$work/manifest.before"
  dump roles.sql --role-only
  dump schema.sql
  dump data.sql --use-copy --data-only -x storage.buckets_vectors -x storage.vector_indexes
  manifest > "$work/manifest.tsv"
  if cmp -s "$work/manifest.before" "$work/manifest.tsv"; then
    stable=yes
    break
  fi
  echo "backup: data changed during the dump (attempt $i of $attempts), dumping again"
done
rm -f "$work/manifest.before" "$work/dump.err"

# Sanity checks on the plain dump before it is sealed.
[[ -s "$work/schema.sql" ]] || die "schema.sql is empty"
[[ -s "$work/data.sql" ]] || die "data.sql is empty"
grep -q '^CREATE TABLE IF NOT EXISTS "public"\.' "$work/schema.sql" || die "schema.sql has no public tables"
table_count=$(grep -c $'^rows\tpublic\\.' "$work/manifest.tsv" || true)
[[ "$table_count" -gt 0 ]] || die "manifest lists no tables"
copy_count=$(grep -c '^COPY "public"\.' "$work/data.sql" || true)
[[ "$copy_count" -ge "$table_count" ]] || die "data.sql covers $copy_count of $table_count public tables"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
{
  echo "format=sgfinance-backup/1"
  echo "created_utc=$stamp"
  echo "consistent=$stable"
  echo "public_tables=$table_count"
  echo "server_version=$(psql "$SUPABASE_DB_URL" -X -At -c 'show server_version')"
  echo "cli_version=$("$supabase_bin" --version 2>/dev/null | head -n 1)"
} > "$work/meta.txt"

name="sgfinance-$stamp.tar.gz.age"
tar -C "$work" -cf - meta.txt manifest.tsv roles.sql schema.sql data.sql \
  | gzip -9 \
  | age "${recipients[@]}" -o "$work/$name"
[[ "$(head -c 21 "$work/$name")" == "age-encryption.org/v1" ]] || die "output is not age-encrypted"
size=$(wc -c < "$work/$name")

if [[ -n "${BACKUP_OUTPUT_DIR:-}" ]]; then
  mkdir -p "$BACKUP_OUTPUT_DIR"
  cp "$work/$name" "$BACKUP_OUTPUT_DIR/$name"
  where="$BACKUP_OUTPUT_DIR/$name"
else
  key="${BACKUP_S3_PREFIX:-sgfinance}/${stamp:0:4}/${stamp:4:2}/$name"
  aws s3 cp "$work/$name" "s3://$BACKUP_S3_BUCKET/$key" \
    --endpoint-url "$BACKUP_S3_ENDPOINT" --only-show-errors --no-progress
  stored=$(aws s3api head-object --bucket "$BACKUP_S3_BUCKET" --key "$key" \
    --endpoint-url "$BACKUP_S3_ENDPOINT" --query ContentLength --output text)
  [[ "$stored" == "$size" ]] || die "uploaded size $stored does not match $size"
  where="s3://$BACKUP_S3_BUCKET/$key"
fi

echo "backup: saved $where ($size bytes, $table_count tables, consistent=$stable, $(( $(date -u +%s) - started ))s)"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "Encrypted backup saved: \`$name\`, $size bytes, $table_count tables, consistent=$stable." >> "$GITHUB_STEP_SUMMARY"
fi
[[ "$stable" == yes ]] || die "data kept changing during the dump; the backup was saved but may be slightly inconsistent"
