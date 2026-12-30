/** Migration 113: Travel and Tax & Misc Fees for users with a saved budget. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, MIGRATIONS_DIR, type TestDb } from "./test-db";

const SQL = readFileSync(path.join(MIGRATIONS_DIR, "113_default_budget_categories.sql"), "utf8");

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

async function userWithBudget(months: string[], lines: [string, string][]) {
  const u = await createUser(db);
  for (const m of months) await db.query("insert into budget_months (user_id, month) values ($1, $2)", [u, m]);
  for (const [i, [category, type]] of lines.entries()) {
    await db.query(
      "insert into budget_lines (user_id, category, line_type, sort_order) values ($1, $2, $3, $4)",
      [u, category, type, i]
    );
  }
  return u;
}
const linesOf = async (u: string) =>
  (await db.query("select category from budget_lines where user_id = $1 order by sort_order", [u])).map((r) => r.category);
const monthsOf = (u: string) =>
  db.query(
    `select bl.category, m.month, m.amount::float amount from budget_line_months m
     join budget_lines bl on bl.id = m.budget_line_id where m.user_id = $1 order by m.month, m.sort_order`,
    [u]
  );

describe("113 default budget categories", () => {
  it("adds both at $0 from the month that applies now, leaving earlier months alone", async () => {
    const u = await userWithBudget(["2020-01", "2020-02", "2999-01"], [["Food", "spend"]]);
    await db.exec(SQL);
    expect(await linesOf(u)).toEqual(["Food", "Travel", "Tax & Misc Fees"]);
    expect(await monthsOf(u)).toEqual(
      ["2020-02", "2999-01"].flatMap((month) => [
        { category: "Travel", month, amount: 0 },
        { category: "Tax & Misc Fees", month, amount: 0 },
      ])
    );
    await db.exec(SQL);
    expect(await linesOf(u)).toHaveLength(3);
  });

  it("skips categories the user already has, any case or type", async () => {
    const u = await userWithBudget(["2020-01"], [["travel ", "fixed"], ["TAX & MISC FEES", "spend"]]);
    await db.exec(SQL);
    expect(await linesOf(u)).toHaveLength(2);
  });

  it("leaves users without a saved budget to the app", async () => {
    const u = await userWithBudget([], []);
    await db.exec(SQL);
    expect(await linesOf(u)).toEqual([]);
  });
});
