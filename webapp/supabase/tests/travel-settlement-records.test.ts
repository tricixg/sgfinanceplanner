/**
 * DATA-09 (migration 102): travel settlements are linked to the deposits and
 * expenses they created by id. Checks the backfill and the access rule.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, MIGRATIONS_DIR, type TestDb } from "./test-db";
import { newAccount, one } from "./fixtures";

const MIGRATION = "102_travel_settlement_records.sql";

let db: TestDb;
let alice: string;
let bob: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
  bob = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

const runBackfill = () => db.exec(readFileSync(path.join(MIGRATIONS_DIR, MIGRATION), "utf8"));

async function id(sql: string, params: unknown[]): Promise<string> {
  return (await one<{ id: string }>(db, sql, params)).id;
}

async function trip(userId: string, name: string) {
  return id(
    "insert into travel_trips (user_id, name, start_date, end_date) values ($1, $2, '2026-11-20', '2026-11-30') returning id",
    [userId, name]
  );
}

async function companion(userId: string, tripId: string, name: string) {
  return id(
    "insert into travel_trip_companions (user_id, trip_id, name) values ($1, $2, $3) returning id",
    [userId, tripId, name]
  );
}

async function cashAccount(userId: string) {
  const savings = await newAccount(db, userId, 0);
  const fa = await id(
    "insert into financial_accounts (user_id, name, account_type, savings_account_id) values ($1, 'Cash', 'cash', $2) returning id",
    [userId, savings]
  );
  return { savings, fa };
}

async function deposit(userId: string, accountId: string, amount: number, note: string, occurredAt: string) {
  return id(
    "insert into savings_transactions (user_id, account_id, kind, amount, note, occurred_at) values ($1, $2, 'deposit', $3, $4, $5) returning id",
    [userId, accountId, amount, note, occurredAt]
  );
}

async function settlement(
  userId: string,
  tripId: string,
  companionId: string,
  direction: "received" | "paid",
  amount: number,
  settledAt: string,
  fa: string | null,
  firstDeposit: string | null
) {
  return id(
    `insert into travel_companion_settlements
       (user_id, trip_id, companion_id, direction, amount, settled_at, financial_account_id, savings_transaction_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [userId, tripId, companionId, direction, amount, settledAt, fa, firstDeposit]
  );
}

async function linksOf(settlementId: string) {
  const rows = await db.query<{ savings_transaction_id: string | null; expense_id: string | null }>(
    "select savings_transaction_id, expense_id from travel_settlement_records where settlement_id = $1 order by created_at",
    [settlementId]
  );
  return rows.map((r) => r.savings_transaction_id ?? r.expense_id);
}

describe("travel_settlement_records backfill", () => {
  it("links every deposit of a received settlement: the first by id, the rest by note and time", async () => {
    const t = await trip(alice, "Perth");
    const amy = await companion(alice, t, "Amy");
    const { savings, fa } = await cashAccount(alice);
    const at = "2026-12-17T04:00:00Z"; // 12:00 SGT
    const d1 = await deposit(alice, savings, 120, "share reimbursement: Perth — Amy · Flight 2026-11-24", at);
    const d2 = await deposit(alice, savings, 80, "share reimbursement: Perth — Amy · Hotel 2026-11-25", at);
    const d3 = await deposit(alice, savings, 10, "lump reimbursement: Perth", at);
    const unrelated = await deposit(alice, savings, 99, "salary", at);
    const s = await settlement(alice, t, amy, "received", 210, "2026-12-17", fa, d1);

    await runBackfill();

    expect((await linksOf(s)).sort()).toEqual([d1, d2, d3].sort());
    expect(await linksOf(s)).not.toContain(unrelated);
  });

  it("links a repayment expense to its paid settlement", async () => {
    const t = await trip(alice, "Tokyo");
    const ben = await companion(alice, t, "Ben");
    const { fa } = await cashAccount(alice);
    const e = await id(
      "insert into expenses (user_id, amount, category, spent_at, note, financial_account_id) values ($1, 50, 'Travel', '2026-12-18', 'paid back Ben: Tokyo', $2) returning id",
      [alice, fa]
    );
    const s = await settlement(alice, t, ben, "paid", 50, "2026-12-18", fa, null);

    await runBackfill();

    expect(await linksOf(s)).toEqual([e]);
  });

  it("leaves a deposit unlinked when two settlements fit it", async () => {
    const t = await trip(alice, "Bali");
    const c1 = await companion(alice, t, "Cat");
    const c2 = await companion(alice, t, "Dan");
    const { savings, fa } = await cashAccount(alice);
    // A lump note names only the trip, so either companion's settlement fits.
    const lump = await deposit(alice, savings, 40, "lump reimbursement: Bali", "2026-12-19T04:00:00Z");
    const s1 = await settlement(alice, t, c1, "received", 40, "2026-12-19", fa, null);
    const s2 = await settlement(alice, t, c2, "received", 40, "2026-12-19", fa, null);

    await runBackfill();

    expect(await linksOf(s1)).toEqual([]);
    expect(await linksOf(s2)).toEqual([]);
    expect(await one<{ n: number }>(db, "select count(*)::int n from travel_settlement_records where savings_transaction_id = $1", [lump])).toEqual({ n: 0 });
  });

  it("is safe to run again: no duplicate links", async () => {
    const before = await one<{ n: number }>(db, "select count(*)::int n from travel_settlement_records");
    await runBackfill();
    const after = await one<{ n: number }>(db, "select count(*)::int n from travel_settlement_records");
    expect(after.n).toBe(before.n);
  });

  it("goes with its settlement, but stays when the deposit itself is deleted", async () => {
    const t = await trip(alice, "Seoul");
    const amy = await companion(alice, t, "Amy");
    const { savings, fa } = await cashAccount(alice);
    const d = await deposit(alice, savings, 30, "lump reimbursement: Seoul", "2026-12-20T04:00:00Z");
    const s = await settlement(alice, t, amy, "received", 30, "2026-12-20", fa, d);
    await runBackfill();

    await db.query("delete from savings_transactions where id = $1", [d]);
    expect(await linksOf(s)).toEqual([d]); // still readable, so the app can find the settlement

    await db.query("delete from travel_companion_settlements where id = $1", [s]);
    expect(await linksOf(s)).toEqual([]);
  });
});

describe("travel_settlement_records access", () => {
  it("a user can link to their own settlement but not to someone else's", async () => {
    const t = await trip(alice, "Hanoi");
    const amy = await companion(alice, t, "Amy");
    const s = await settlement(alice, t, amy, "received", 10, "2026-12-21", null, null);
    const fakeTxn = "00000000-0000-0000-0000-000000000001";

    await expect(
      db.asUser(
        bob,
        "insert into travel_settlement_records (user_id, settlement_id, savings_transaction_id) values ($1, $2, $3)",
        [bob, s, fakeTxn]
      )
    ).rejects.toThrow(/row-level security/);

    await db.asUser(
      alice,
      "insert into travel_settlement_records (user_id, settlement_id, savings_transaction_id) values ($1, $2, $3)",
      [alice, s, fakeTxn]
    );
    expect(await db.asUser(bob, "select * from travel_settlement_records where settlement_id = $1", [s])).toEqual([]);
    expect(await db.asUser(alice, "select * from travel_settlement_records where settlement_id = $1", [s])).toHaveLength(1);
  });

  it("a link names exactly one deposit or expense", async () => {
    const t = await trip(alice, "Taipei");
    const amy = await companion(alice, t, "Amy");
    const s = await settlement(alice, t, amy, "received", 10, "2026-12-22", null, null);
    await expect(
      db.query("insert into travel_settlement_records (user_id, settlement_id) values ($1, $2)", [alice, s])
    ).rejects.toThrow(/one_record/);
  });
});
