# Database backups

The app runs on Supabase's Free plan, which keeps no downloadable backups. This
folder adds a daily encrypted export to private storage outside Supabase, a
restore script that proves a restore is complete, and a monthly restore drill.
It answers audit finding BKP-01.

## How it works

```
GitHub Actions, 03:00 Singapore time daily   (.github/workflows/db-backup.yml)
  supabase db dump  →  roles.sql, schema.sql, data.sql   (Supabase's own backup format)
  manifest.sql      →  manifest.tsv: row count + checksum per table, money totals
  tar | gzip | age -r <public key>   (encrypted in memory, before anything is uploaded)
  → private bucket: sgfinance/YYYY/MM/sgfinance-<UTC time>.tar.gz.age
```

- **Encrypted with a public key.** GitHub only holds the age *public* key, which
  can encrypt but never decrypt. The *private* key stays with you. Someone who
  gets into the bucket sees only ciphertext.
- **Nothing public.** This repository and its Actions logs are public. The dump
  is never committed, attached to a release, uploaded as a workflow artifact or
  cached, and on GitHub the scripts print only names, counts and sizes. Money
  totals are shown only when you run a restore on your own computer. The
  database password is masked in the log.
- **Consistent.** The manifest is taken before and after the dump. If anything
  changed in between, the dump is redone (up to 3 times).
- **Checked.** A restore recomputes the manifest on the restored database and
  compares every table's row count and checksum, so "restored" means "the same
  data", not just "no errors".
- **What a backup holds.** Every table in `public`, plus Supabase's `auth`
  (sign-in accounts, password hashes, sessions) and `storage` tables. The app
  stores no files in Supabase Storage today, so there are no files to copy.
  Edge function code is in this repository; its secrets are not in the backup.

| File | Purpose |
|---|---|
| `backup.sh` | Dump, manifest, encrypt, upload (or save to a folder with `BACKUP_OUTPUT_DIR`) |
| `restore.sh` | Decrypt, restore into an empty database, compare with the manifest |
| `drill.sh` | Restore the newest backup into a throwaway local Supabase and check it |
| `manifest.sql` | Row counts, checksums and money totals (read-only) |
| `test-roundtrip.sh` | End-to-end test with made-up data; runs in CI on pull requests |

## One-time setup

The workflow does nothing until step 4 is done.

### 1. Make the encryption key (on your own computer)

```sh
brew install age                      # macOS; or see https://github.com/FiloSottile/age
age-keygen -pq=false -o sgfinance-backup-key.txt
```

The file holds the **private key** (`AGE-SECRET-KEY-…`) and prints the
**public key** (`age1…`, 62 characters). `-pq=false` matters: newer versions of
`age` otherwise make an `age1pq1…` key, which GitHub's runner can't use. Save the whole file in your password manager and keep
a second copy somewhere offline. **If this key is lost, every backup is
unreadable.** Then delete the file from your Downloads or desktop.

### 2. Make a private bucket

Any S3-compatible storage works. Backups are small (tens of kilobytes to a few
megabytes each), so 90 days of daily backups fit in the free allowance of both:

| Provider | Free allowance | After that | Notes |
|---|---|---|---|
| Backblaze B2 (suggested) | First 10 GB | about $6.95 per TB a month | Endpoint like `https://s3.us-west-004.backblazeb2.com`, region `us-west-004` |
| Cloudflare R2 | 10 GB-month | $0.0185 per GB-month | Endpoint `https://<account id>.r2.cloudflarestorage.com`, region `auto`; may ask for a card to turn R2 on |

Prices are from each provider's pricing page in December 2026; check them when
you sign up.

In the provider's dashboard:

1. Create a **private** bucket, for example `sgfinance-backups`.
2. Add a lifecycle rule that deletes files after **90 days**.
3. Create an access key limited to **that bucket only**, with read and write.

### 3. Get the database connection string

In Supabase, open **Connect** and copy the **Session pooler** string (GitHub's
runners have no IPv6, so the direct connection does not work). Put in the
database password. It looks like
`postgresql://postgres.<project ref>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`.

### 4. Add GitHub secrets and variables

Repository **Settings → Secrets and variables → Actions**. Use **Repository**
secrets and variables, not Environment ones: the workflow can't see those and
the run shows as skipped.

| Kind | Name | Value |
|---|---|---|
| Secret | `SUPABASE_DB_URL` | The session pooler string from step 3 |
| Secret | `BACKUP_S3_ACCESS_KEY_ID` | Bucket access key ID |
| Secret | `BACKUP_S3_SECRET_ACCESS_KEY` | Bucket secret key |
| Variable | `BACKUP_S3_BUCKET` | Bucket name |
| Variable | `BACKUP_S3_ENDPOINT` | Endpoint URL (table above) |
| Variable | `BACKUP_S3_REGION` | Region (table above) |
| Variable | `BACKUP_AGE_RECIPIENT` | The `age1…` **public** key. Never the private key; the script refuses one. |

### 5. Run it once

**Actions → Database backup → Run workflow.** The log ends with
`backup: saved s3://…`. Check the file is in the bucket.

GitHub emails you when a scheduled run fails. GitHub also pauses scheduled
workflows in public repositories after 60 days with no commits; if that happens,
re-enable it on the Actions tab.

### 6. Optional: automatic monthly restore drill

`.github/workflows/db-restore-drill.yml` restores the newest backup into a
throwaway Supabase stack on the runner on the 1st of each month, checks every
table, and fails if the newest backup is more than 36 hours old.

It needs the **private** key as a GitHub secret. The trade-off: anyone who can
change this repository's workflows could then read backups. That person could
already read the live database through `SUPABASE_DB_URL`, so the drill adds
little exposure, but the bucket on its own stays unreadable only while the
private key is kept out of GitHub. If you prefer that, skip this step and run
`drill.sh` yourself each month (below).

To turn it on: secret `BACKUP_AGE_IDENTITY` = the whole contents of
`sgfinance-backup-key.txt`; variable `BACKUP_DRILL_ENABLED` = `true`.

## Restoring after data loss

Restore into a **new** Supabase project, never over the live one. `restore.sh`
refuses a database that already has tables.

You need `psql` (16 or newer), `age` and, to download from the bucket, the AWS
CLI (`brew install libpq age awscli`). Docker is not needed.

1. **Create a new Supabase project** in the same region (Singapore). Under
   Database → Extensions, the defaults this app uses (`pgcrypto`, `uuid-ossp`)
   are already on.
2. **Get the backup.** Download the file you want from the bucket, or pass its
   `s3://…` address (with the bucket key in `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY` and `BACKUP_S3_ENDPOINT`).
3. **Restore and check:**

   ```sh
   export BACKUP_AGE_IDENTITY_FILE=/path/to/sgfinance-backup-key.txt
   webapp/supabase/backup/restore.sh sgfinance-20270101T190000Z.tar.gz.age \
     'postgresql://postgres.<new ref>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'
   ```

   It ends with `PASS, all N public tables match` and the money totals, or
   `FAIL` with the tables that differ. Run it again with `--verify` to
   re-check without restoring.
4. **Point the app at the new project.** In Vercel, update
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and the service
   role key, then redeploy. Copy Auth settings (site URL, redirect URLs, sign-in
   providers), redeploy the `log-expense` edge function with its secrets, and
   point the Telegram bot webhook at the new address if it uses one.
5. **Sign in again.** Passwords carry over (the hashes are restored), but the
   new project has a new signing key, so every device has to sign in once.

## Monthly restore check by hand

With Docker and the Supabase CLI installed:

```sh
export BACKUP_AGE_IDENTITY_FILE=/path/to/sgfinance-backup-key.txt
webapp/supabase/backup/drill.sh sgfinance-20270101T190000Z.tar.gz.age
```

It starts a throwaway local Supabase, restores, compares every table with the
manifest, prints the time taken, and deletes the stack. Nothing touches the live
database.

## Tested

`test-roundtrip.sh` applies every migration to a local Supabase stack, adds
made-up rows (including an auth user and a storage bucket), backs up with a
throwaway key, checks the file is encrypted, restores into a second fresh stack
and compares all tables. It runs in CI (`db-backup-test.yml`) whenever these
scripts or the migrations change, so a migration that breaks backup or restore
is caught before it merges. The upload and download path was tested against a
local S3 server.
