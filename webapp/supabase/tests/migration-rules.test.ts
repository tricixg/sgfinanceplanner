import { describe, expect, it } from "vitest";
import { checkAddOnly, checkMigrationNames, stripSqlBodies } from "./migration-rules";

describe("checkMigrationNames", () => {
  it("accepts a clean sequence", () => {
    expect(checkMigrationNames(["001_a.sql", "002_b_c.sql"])).toEqual([]);
  });
  it("flags duplicates, gaps and bad names", () => {
    expect(checkMigrationNames(["001_a.sql", "001_b.sql"])).toEqual([
      "001_b.sql: number 001 already used by 001_a.sql",
    ]);
    expect(checkMigrationNames(["001_a.sql", "003_c.sql"])).toEqual([
      "003_c.sql: expected number 002 (no gaps)",
    ]);
    expect(checkMigrationNames(["001_A.sql"])).toEqual(["001_A.sql: name must be NNN_snake_case.sql"]);
  });
});

describe("checkAddOnly (OPS-02)", () => {
  const ok = "-- 096: thing\n-- Rollback: code rollback needs no SQL; the new column is ignored by old code.\n";

  it("accepts add-only changes, including deletes and drops inside function bodies", () => {
    const sql =
      ok +
      "alter table public.expenses add column if not exists note text;\n" +
      "create index if not exists expenses_note_idx on public.expenses (note);\n" +
      "drop policy if exists p on public.expenses; create policy p on public.expenses using (true);\n" +
      "drop function if exists public.f(uuid);\n" +
      "create or replace function public.f(p uuid) returns void language plpgsql as $$\n" +
      "begin delete from expenses where id = p; drop table if exists tmp; end $$;\n" +
      "alter table public.expenses alter column note set default '';\n" +
      "alter table public.expenses drop constraint if exists c;\n" +
      "update public.expenses set note = 'drop table x' where note is null;";
    expect(checkAddOnly("096_x.sql", sql)).toEqual([]);
  });

  it("needs a Rollback line", () => {
    expect(checkAddOnly("096_x.sql", "alter table t add column c int;")).toEqual([
      '096_x.sql: needs a "-- Rollback:" comment saying how to undo it',
    ]);
  });

  it.each([
    ["drop table if exists public.old_stuff", "drops a table"],
    ["alter table public.t drop column if exists c", "drops a column"],
    ["alter table public.t drop c", "drops a column"],
    ["alter table public.t alter column c type numeric(14, 2)", "changes a column's type"],
    ["alter table public.t alter column c set not null", "set not null"],
    ["alter table public.t rename column a to b", "renames"],
    ["alter table public.t rename to u", "renames"],
    ["truncate public.t", "truncate"],
    ["delete from public.t where true", "deletes rows"],
    ["drop function if exists public.gone(uuid)", "drops function gone without recreating it"],
  ])("flags %s", (stmt, expected) => {
    const problems = checkAddOnly("096_x.sql", `${ok}${stmt};`);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });

  it("allows a destructive change in a deliberate contract step", () => {
    const sql = ok + "-- contract: the app stopped reading t.c in the release after 096.\nalter table t drop column c;";
    expect(checkAddOnly("097_x.sql", sql)).toEqual([]);
  });

  it("strips comments, strings and dollar-quoted bodies", () => {
    expect(stripSqlBodies("a -- drop table x\nb /* truncate */ 'it''s' $f$ delete from t $f$ c").replace(/\s+/g, " ")).toBe(
      "a b '' $body$ c"
    );
  });
});
