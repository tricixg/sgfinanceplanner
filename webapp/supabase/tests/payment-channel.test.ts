/** 091: expenses.payment_channel, written through expense_create_with_ledger. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, createUser, type TestDb } from "./test-db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("saves a payment channel, defaults to null and rejects unknown values", async () => {
  const user = await createUser(db);
  const create = (extra: object) =>
    db.asUser(user, "select expense_create_with_ledger(p_user_id => $1, p_expense => $2) as r", [
      user,
      JSON.stringify({ amount: 5, category: "Food", note: "", spent_at: "2026-12-23", ...extra }),
    ]) as Promise<{ r: { expense: { payment_channel: string | null } } }[]>;

  expect((await create({ payment_channel: "online" }))[0].r.expense.payment_channel).toBe("online");
  expect((await create({}))[0].r.expense.payment_channel).toBeNull();
  await expect(create({ payment_channel: "cash" })).rejects.toThrow(/payment_channel_check/);
});
