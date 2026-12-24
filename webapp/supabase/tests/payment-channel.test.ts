/** 091, 105 and 106: payment_channel on expenses (via expense_create_with_ledger) and recurring_subscriptions. */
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
  expect((await create({ payment_channel: "singtel" }))[0].r.expense.payment_channel).toBe("singtel");
  expect((await create({}))[0].r.expense.payment_channel).toBeNull();
  await expect(create({ payment_channel: "cash" })).rejects.toThrow(/payment_channel_check/);
});

it("recurring items accept the same payment channels", async () => {
  const user = await createUser(db);
  const add = (channel: string | null) =>
    db.asUser(
      user,
      "insert into recurring_subscriptions (user_id, name, amount, payment_channel) values ($1, 'Spotify', 11.98, $2) returning payment_channel",
      [user, channel]
    );
  expect(await add("online")).toEqual([{ payment_channel: "online" }]);
  expect(await add("singtel")).toEqual([{ payment_channel: "singtel" }]);
  expect(await add(null)).toEqual([{ payment_channel: null }]);
  await expect(add("cash")).rejects.toThrow(/payment_channel_check/);
});
