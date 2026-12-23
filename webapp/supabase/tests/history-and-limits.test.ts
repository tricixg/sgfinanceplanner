/**
 * DATA-10 (migration 103): the database keeps an account's, pool's, card's, fund's or
 * holding's history when the parent row is deleted directly, and money columns that are
 * never negative refuse negative values.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, type DbError, type TestDb } from "./test-db";
import { count, newAccount, newFund, newHousehold, newPool, one } from "./fixtures";

let db: TestDb;
let alice: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

async function errorCode(sql: string, params: unknown[] = []): Promise<string | undefined> {
  try {
    await db.query(sql, params);
  } catch (e) {
    return (e as DbError).code;
  }
  return undefined;
}

const FK_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";

async function newCard(userId: string): Promise<string> {
  return (
    await one<{ id: string }>(
      db,
      "insert into credit_cards (user_id, card_key, name) values ($1, gen_random_uuid()::text, 'Card') returning id",
      [userId]
    )
  ).id;
}

async function newStatement(userId: string, cardId: string): Promise<string> {
  return (
    await one<{ id: string }>(
      db,
      `insert into card_statements (user_id, credit_card_id, cycle_start_date, cycle_end_date,
         statement_close_date, payment_due_date)
       values ($1, $2, '2026-10-16', '2026-11-15', '2026-11-15', '2026-12-05') returning id`,
      [userId, cardId]
    )
  ).id;
}

async function newHolding(userId: string): Promise<string> {
  return (
    await one<{ id: string }>(
      db,
      "insert into holdings (user_id, name, ticker, market, qty, avg_cost, last_price) values ($1, 'DBS', 'D05', 'SGX', 10, 30, 35) returning id",
      [userId]
    )
  ).id;
}

async function addDividend(userId: string, holdingId: string): Promise<void> {
  await db.query(
    "insert into holding_dividends (user_id, holding_id, per_share, qty, amount) values ($1, $2, 0.5, 10, 5)",
    [userId, holdingId]
  );
}

async function addAccountTx(userId: string, accountId: string): Promise<void> {
  await db.query(
    "insert into savings_transactions (user_id, account_id, kind, amount, balance_after) values ($1, $2, 'deposit', 100, 100)",
    [userId, accountId]
  );
}

describe("history is kept when a parent row is deleted directly (DATA-10)", () => {
  it("cash account: refused with transactions, allowed without", async () => {
    const used = await newAccount(db, alice, 0);
    await addAccountTx(alice, used);
    expect(await errorCode("delete from user_savings_accounts where id = $1", [used])).toBe(FK_VIOLATION);
    expect(await count(db, "select count(*)::int as n from savings_transactions where account_id = $1", [used])).toBe(1);

    const unused = await newAccount(db, alice, 0);
    expect(await errorCode("delete from user_savings_accounts where id = $1", [unused])).toBeUndefined();
  });

  it("household pool: refused with transactions, allowed without", async () => {
    const hh = await newHousehold(db, [alice]);
    const used = await newPool(db, hh, 0);
    await db.query(
      "insert into savings_transactions (user_id, household_id, pool_id, kind, amount, balance_after) values ($1, $2, $3, 'deposit', 50, 50)",
      [alice, hh, used]
    );
    expect(await errorCode("delete from savings_pools where id = $1", [used])).toBe(FK_VIOLATION);

    const unused = await newPool(db, hh, 0);
    expect(await errorCode("delete from savings_pools where id = $1", [unused])).toBeUndefined();

    // Deleting the whole household still takes its pools and their ledger with it.
    await db.query("delete from household_members where household_id = $1", [hh]);
    expect(await errorCode("delete from households where id = $1", [hh])).toBeUndefined();
    expect(await count(db, "select count(*)::int as n from savings_pools where household_id = $1", [hh])).toBe(0);
    expect(await count(db, "select count(*)::int as n from savings_transactions where household_id = $1", [hh])).toBe(0);
  });

  it("credit card: refused with statements or cashback, allowed without", async () => {
    const used = await newCard(alice);
    const stmt = await newStatement(alice, used);
    expect(await errorCode("delete from credit_cards where id = $1", [used])).toBe(FK_VIOLATION);
    expect(await count(db, "select count(*)::int as n from card_statements where credit_card_id = $1", [used])).toBe(1);

    await db.query(
      "insert into card_cashback (user_id, credit_card_id, card_statement_id, amount, credited_at) values ($1, $2, $3, 5, '2026-11-15')",
      [alice, used, stmt]
    );
    expect(await errorCode("delete from credit_cards where id = $1", [used])).toBe(FK_VIOLATION);

    const unused = await newCard(alice);
    expect(await errorCode("delete from credit_cards where id = $1", [unused])).toBeUndefined();
  });

  it("fund: refused with transactions, allowed without", async () => {
    const used = await newFund(db, alice, 0);
    await db.query(
      "insert into fund_transactions (user_id, fund_id, kind, amount, balance_after) values ($1, $2, 'deposit', 200, 200)",
      [alice, used]
    );
    expect(await errorCode("delete from investment_funds where id = $1", [used])).toBe(FK_VIOLATION);

    const unused = await newFund(db, alice, 0);
    expect(await errorCode("delete from investment_funds where id = $1", [unused])).toBeUndefined();
  });

  it("holding: refused with dividends; allowed without", async () => {
    const h = await newHolding(alice);
    await addDividend(alice, h);
    expect(await errorCode("delete from holdings where id = $1", [h])).toBe(FK_VIOLATION);
    expect(await count(db, "select count(*)::int as n from holding_dividends where holding_id = $1", [h])).toBe(1);

    await db.query("delete from holding_dividends where holding_id = $1", [h]);
    expect(await errorCode("delete from holdings where id = $1", [h])).toBeUndefined();
  });

  it("deleting a user still removes all of their rows, history included", async () => {
    const bob = await createUser(db);
    const acct = await newAccount(db, bob, 0);
    await addAccountTx(bob, acct);
    const card = await newCard(bob);
    await newStatement(bob, card);
    const fund = await newFund(db, bob, 0);
    await db.query(
      "insert into fund_transactions (user_id, fund_id, kind, amount, balance_after) values ($1, $2, 'deposit', 10, 10)",
      [bob, fund]
    );
    const h = await newHolding(bob);
    await addDividend(bob, h);

    expect(await errorCode("delete from auth.users where id = $1", [bob])).toBeUndefined();
    for (const table of ["user_savings_accounts", "savings_transactions", "credit_cards", "card_statements", "investment_funds", "fund_transactions", "holdings", "holding_dividends"]) {
      expect(await count(db, `select count(*)::int as n from ${table} where user_id = $1`, [bob])).toBe(0);
    }
  });

  it("holdings can be hidden instead (migration 104)", async () => {
    const h = await newHolding(alice);
    const row = await one<{ hidden: boolean }>(db, "select hidden from holdings where id = $1", [h]);
    expect(row.hidden).toBe(false);
    await db.query("update holdings set hidden = true where id = $1", [h]);
    expect((await one<{ hidden: boolean }>(db, "select hidden from holdings where id = $1", [h])).hidden).toBe(true);
  });

  it("the six foreign keys no longer cascade", async () => {
    const rows = await db.query<{ conname: string; confdeltype: string }>(
      `select conname, confdeltype from pg_constraint where conname = any($1)`,
      [[
        "savings_transactions_account_id_fkey",
        "savings_transactions_pool_id_fkey",
        "card_statements_credit_card_id_fkey",
        "card_cashback_credit_card_id_fkey",
        "fund_transactions_fund_id_fkey",
        "holding_dividends_holding_id_fkey",
      ]]
    );
    expect(rows).toHaveLength(6);
    // 'a' = NO ACTION
    expect(rows.every((r) => r.confdeltype === "a")).toBe(true);
  });
});

describe("money column limits (DATA-10)", () => {
  it("refuses a negative expense amount and allows zero", async () => {
    expect(
      await errorCode("insert into expenses (user_id, amount, spent_at) values ($1, -5, '2026-12-01')", [alice])
    ).toBe(CHECK_VIOLATION);
    expect(
      await errorCode("insert into expenses (user_id, amount, spent_at) values ($1, 0, '2026-12-01')", [alice])
    ).toBeUndefined();
  });

  it("refuses an out-of-range card APR or statement day", async () => {
    const card = await newCard(alice);
    expect(await errorCode("update credit_cards set interest_rate_apr = 150 where id = $1", [card])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update credit_cards set interest_rate_apr = -1 where id = $1", [card])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update credit_cards set statement_day = 0 where id = $1", [card])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update credit_cards set payment_due_day = 32 where id = $1", [card])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update credit_cards set interest_rate_apr = 27.8, statement_day = 31 where id = $1", [card])).toBeUndefined();
  });

  it("refuses negative holding quantities, prices and dividends", async () => {
    const h = await newHolding(alice);
    expect(await errorCode("update holdings set qty = -1 where id = $1", [h])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update holdings set last_price = -0.01 where id = $1", [h])).toBe(CHECK_VIOLATION);
    expect(
      await errorCode(
        "insert into holding_dividends (user_id, holding_id, per_share, qty, amount) values ($1, $2, 0.5, 10, -5)",
        [alice, h]
      )
    ).toBe(CHECK_VIOLATION);
  });

  it("refuses a negative loan balance and allows zero", async () => {
    const loan = await one<{ id: string }>(
      db,
      "insert into loans (user_id, name, monthly, outstanding) values ($1, 'Loan', 10, 100) returning id",
      [alice]
    );
    expect(await errorCode("update loans set outstanding = -1 where id = $1", [loan.id])).toBe(CHECK_VIOLATION);
    expect(await errorCode("update loans set outstanding = 0 where id = $1", [loan.id])).toBeUndefined();
  });

  it("still allows signed ledger amounts (withdrawals are negative)", async () => {
    const acct = await newAccount(db, alice, 100);
    expect(
      await errorCode(
        "insert into savings_transactions (user_id, account_id, kind, amount, balance_after) values ($1, $2, 'withdrawal', -40, 60)",
        [alice, acct]
      )
    ).toBeUndefined();
  });
});
