/** 112: annual fee settings and yearly results. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, createUser, type TestDb } from "./test-db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("checks values, keeps one row per card and year, and hides rows from other users", async () => {
  const user = await createUser(db);
  const other = await createUser(db);
  const run = (sql: string, params: unknown[]) => db.asUser(user, sql, params);
  const [card] = (await run(
    "insert into credit_cards (user_id, card_key, name) values ($1, 'k', 'Card') returning *",
    [user]
  )) as Record<string, unknown>[];
  expect(card).toMatchObject({ annual_fee: null, approved_on: null, annual_fee_date_estimated: false });
  await expect(run("update credit_cards set annual_fee = -1 where id = $1", [card.id])).rejects.toThrow(/nonneg/);

  const insert = "insert into card_annual_fees (user_id, credit_card_id, cycle_no, status) values ($1, $2, $3, $4)";
  await run(insert, [user, card.id, 1, null]);
  await expect(run(insert, [user, card.id, 1, "paid"])).rejects.toThrow(/card_cycle_uidx/);
  await expect(run(insert, [user, card.id, 0, "paid"])).rejects.toThrow(/check/);
  await expect(run(insert, [user, card.id, 2, "maybe"])).rejects.toThrow(/check/);

  expect(await db.asUser(other, "select * from card_annual_fees", [])).toEqual([]);
  await expect(db.asUser(other, insert, [user, card.id, 3, "paid"])).rejects.toThrow(/row-level security/);
});
