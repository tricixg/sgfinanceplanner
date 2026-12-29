/** 110 and 111: insurance policy details. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, createUser, type TestDb } from "./test-db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("fills defaults for existing-style rows, checks values, and unlinks a deleted plan", async () => {
  const user = await createUser(db);
  const run = (sql: string, params: unknown[]) => db.asUser(user, sql, params);
  const [row] = (await run(
    "insert into insurance_policies (user_id, name, monthly_premium) values ($1, 'Term', 50) returning *",
    [user]
  )) as Record<string, unknown>[];
  expect(row).toMatchObject({ frequency: "monthly", policy_type: "other", ended: false, premium_amount: null, paid_before_amount: null, benefits: [] });

  await expect(run("update insurance_policies set frequency = 'weekly' where id = $1", [row.id])).rejects.toThrow(/frequency_check/);
  await expect(run("update insurance_policies set premium_amount = -1 where id = $1", [row.id])).rejects.toThrow(/nonneg/);

  await expect(run("update insurance_policies set paid_before_amount = -1 where id = $1", [row.id])).rejects.toThrow(/nonneg/);

  const [loan] = (await run(
    "insert into loans (user_id, name, monthly) values ($1, 'Plan', 100) returning id",
    [user]
  )) as { id: string }[];
  await run("update insurance_policies set instalment_loan_id = $1 where id = $2", [loan.id, row.id]);
  await run("delete from loans where id = $1", [loan.id]);
  expect(await run("select instalment_loan_id from insurance_policies where id = $1", [row.id])).toEqual([
    { instalment_loan_id: null },
  ]);
});
