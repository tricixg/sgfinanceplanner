# Database changes and rollback (OPS-02)

Vercel can roll the **code** back in one click. The **database** cannot be rolled back that way: migrations are applied by hand with `supabase db push` and there are no down scripts. So every change is shaped so that rolling the code back never needs SQL, and every migration is rehearsed on a copy before it touches the live database.

## The rule: add first, remove later (expand / contract)

A change that removes or reshapes something is split across releases:

| Release | Database (migration) | Code |
|---|---|---|
| 1. Expand | Add the new table, column (nullable or with a default), function or index. Copy data across if needed (`update … set new = old`). Nothing is dropped. | Unchanged. The old code ignores the new things. |
| 2. Switch | None. | Deploy code that reads and writes the new shape (and, if needed, still writes the old one). |
| 3. Contract | Only once release 2 has run without a rollback for a while: drop the old column or table, tighten `not null`, change a type. Mark the file `-- contract:` (see below). | Unchanged. |

If release 2 goes wrong, roll the code back on Vercel: the old code still finds everything it used. Release 3 is the only step that cannot be undone by a code rollback, so it comes last, after a fresh backup.

### What the tests enforce

From migration **097** on, `supabase/tests/migrations.test.ts` (part of `npm test`, so CI) checks every migration file:

- It has a `-- Rollback:` comment saying how to undo it. Usually: "Code rollback needs no SQL; the new column is ignored by old code." For a contract step, say how to restore from the backup.
- It does not, at the top level, drop a table, view, type or schema, drop a column, change a column's type, add `set not null`, rename a table or column, truncate, delete rows, or drop a function without recreating it. Statements inside function bodies (`$$ … $$`) are not checked: deleting a row inside an RPC is normal.
- A deliberate contract step is allowed when the file has a line `-- contract: <which release stopped using it>`. The other checks then step aside, but the `-- Rollback:` line is still required.

The rules live in `supabase/tests/migration-rules.ts` (`checkAddOnly`). Migrations up to 096 predate the rule (096 passes it apart from the missing `-- Rollback:` line); 027, 053, 056 and 080 are the past examples it would have flagged.

## Release order for a migration

1. **Back up** the live database (the scheduled backup from BKP-01, or a manual `supabase db dump`, kept in private storage, never in this public repo).
2. **Rehearse on a copy** (below).
3. `npx supabase@2 db push --dry-run --db-url "$SUPABASE_DB_URL"`: it must list only the files you expect.
4. `npx supabase@2 db push --db-url "$SUPABASE_DB_URL"`.
5. Merge the PR so Vercel deploys the code.
6. **If the code misbehaves:** promote the previous deployment in Vercel (Instant Rollback). Because the migration only added things, no SQL is needed.
7. **If the migration itself damaged data** (should only be possible in a contract step): restore from the backup taken in step 1 (see the BKP-01 restore notes), then roll the code back.

## Rehearsing on a copy

`webapp/supabase/scripts/rehearse-migrations.sh` restores a backup into an **empty scratch database**, applies the pending migrations in order (each in one transaction), applies them a second time (they must be re-runnable), and fails if any table lost rows.

```bash
cd webapp
REHEARSAL_DB_URL="postgres://…scratch…" supabase/scripts/rehearse-migrations.sh backup.sql 97
```

- `backup.sql` is a plain-SQL dump. `97` is the first migration not yet applied to the live database (`npx supabase@2 migration list --db-url "$SUPABASE_DB_URL"` shows which).
- The script refuses a database that already has tables, and refuses when `REHEARSAL_DB_URL` equals `SUPABASE_DB_URL`.
- **Where the copy lives.** Best: a local Supabase stack (`npx supabase@2 start`, needs Docker) or a spare Supabase project, restored the way Supabase's restore guide describes, because those have the real `auth` schema and roles. For a quick check on plain Postgres, set `REHEARSAL_SHIM=1`: the script first loads the test stand-in for Supabase (`supabase/tests/supabase-shim.sql`), and the backup must then hold only the `public` and `private` schemas, with any `auth.users` rows inserted first.
- **Then check the code both ways.** Run the **current live** code locally against the copy (`NEXT_PUBLIC_SUPABASE_URL` and keys of the copy) and open the main pages: this is the code-rollback check. Then run the new code against it.

The script was rehearsed on 23 Dec 2026 on a local Postgres 16: a database with migrations 001–093 and sample rows, dumped, restored into an empty copy, then 094 applied twice. It passed, and a deliberately destructive test migration was caught ("LOST ROWS: content_jobs had 5 rows, now 4").
