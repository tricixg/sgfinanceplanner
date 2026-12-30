/** Migration 114: fixed keys for the Travel and Tax & Misc Fees budget lines. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, MIGRATIONS_DIR, type TestDb } from "./test-db";

const SQL = readFileSync(path.join(MIGRATIONS_DIR, "114_budget_line_system_key.sql"), "utf8");

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

const addLine = async (u: string, category: string, type: string, order: number) =>
  (
    await db.query<{ id: string }>(
      "insert into budget_lines (user_id, category, line_type, sort_order) values ($1, $2, $3, $4) returning id",
      [u, category, type, order]
    )
  )[0].id;
const addExpense = async (u: string, category: string, auto: string | null = null) =>
  (
    await db.query<{ id: string }>(
      "insert into expenses (user_id, amount, category, spent_at, auto_category) values ($1, 5, $2, '2026-11-01', $3) returning id",
      [u, category, auto]
    )
  )[0].id;
const keys = async (u: string) =>
  (await db.query("select id, system_key from budget_lines where user_id = $1 and system_key is not null order by system_key", [u]));

describe("114 budget line system keys", () => {
  it("keys one line per name, a spend line first, and is re-runnable after a rename", async () => {
    const u = await createUser(db);
    await addLine(u, "Travel", "fixed", 0);
    const travel = await addLine(u, " travel", "spend", 1);
    const tax = await addLine(u, "Tax & Misc Fees", "fixed", 2);
    await db.exec(SQL);
    const want = [{ id: tax, system_key: "tax_misc" }, { id: travel, system_key: "travel" }];
    expect(await keys(u)).toEqual(want);
    await db.query("update budget_lines set category = 'Holidays' where id = $1", [travel]);
    await db.exec(SQL);
    expect(await keys(u)).toEqual(want);
  });

  it("links the user's unlinked expenses of that name, and no others", async () => {
    const [u, other] = [await createUser(db), await createUser(db)];
    const travel = await addLine(u, "Travel", "spend", 0);
    const trip = await addExpense(u, "Travel");
    const rest = [await addExpense(u, "Food"), await addExpense(u, "Travel", "subscription"), await addExpense(other, "Travel")];
    await db.exec(SQL);
    const linkOf = async (id: string) =>
      (await db.query("select budget_line_id l from expenses where id = $1", [id]))[0].l;
    expect(await linkOf(trip)).toBe(travel);
    for (const id of rest) expect(await linkOf(id)).toBeNull();
  });

  it("refuses a second line with the same key", async () => {
    const u = await createUser(db);
    const add = () =>
      db.asUser(u, "insert into budget_lines (user_id, category, line_type, system_key) values ($1, 'T', 'spend', 'travel')", [u]);
    await add();
    await expect(add()).rejects.toMatchObject({ code: "23505" });
  });
});
