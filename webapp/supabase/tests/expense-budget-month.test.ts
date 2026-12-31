/** Migration 116: expenses.budget_month, written on create and by a plain update. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, createUser, type TestDb } from "./test-db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("saves a budget month, defaults to null, rejects bad months and stays private to its owner", async () => {
  const [user, other] = [await createUser(db), await createUser(db)];
  const create = (extra: object) =>
    db.asUser(user, "select expense_create_with_ledger(p_user_id => $1, p_expense => $2) as r", [
      user,
      JSON.stringify({ amount: 5, category: "Food", note: "", spent_at: "2026-12-23", ...extra }),
    ]) as Promise<{ r: { expense: { id: string; budget_month: string | null } } }[]>;

  expect((await create({ budget_month: "2027-01" }))[0].r.expense.budget_month).toBe("2027-01");
  const plain = (await create({}))[0].r.expense;
  expect(plain.budget_month).toBeNull();
  await expect(create({ budget_month: "2027-13" })).rejects.toThrow(/budget_month_check/);

  const move = "update expenses set budget_month = '2027-01' where id = $1 returning budget_month";
  expect(await db.asUser(other, move, [plain.id])).toEqual([]);
  expect(await db.asUser(user, move, [plain.id])).toEqual([{ budget_month: "2027-01" }]);
});
