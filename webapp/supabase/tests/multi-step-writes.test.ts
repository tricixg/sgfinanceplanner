/**
 * DATA-07 (migration 099): travel split save, partner unlink and
 * reimbursement each run as one transaction, through the real wrappers.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { upsertExpenseSplit } from "@/lib/travel/split";
import type { TravelExpenseSplit } from "@/lib/travel/types";
import { unlinkPartner } from "@/lib/household/unlink-partner";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import { saveEstimateExtras } from "@/lib/tax/estimate-load";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, count, newAccount, newExpense, newGoal, newHousehold, newPool, one } from "./fixtures";

let db: TestDb;
let alice: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

/** Service-role stand-in: runs the function as the database owner (RLS bypassed). */
function serviceRoleClient(): SupabaseClient {
  return {
    async rpc(fn: string, args: Record<string, unknown>) {
      const keys = Object.keys(args);
      const named = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
      try {
        const rows = await db.query<{ result: unknown }>(
          `select public.${fn}(${named}) as result`,
          keys.map((k) => args[k])
        );
        return { data: rows[0]?.result ?? null, error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  } as unknown as SupabaseClient;
}

async function tripWithCompanions(userId: string, n: number) {
  const trip = await one<{ id: string }>(
    db,
    "insert into travel_trips (user_id, name, start_date, end_date) values ($1, 'Tokyo', '2026-11-01', '2026-11-05') returning id",
    [userId]
  );
  const companions: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = await one<{ id: string }>(
      db,
      "insert into travel_trip_companions (user_id, trip_id, name) values ($1, $2, $3) returning id",
      [userId, trip.id, `C${i}`]
    );
    companions.push(c.id);
  }
  return { tripId: trip.id, companions };
}

const split = (shares: { companionId: string; shareAmount: number }[]): TravelExpenseSplit =>
  ({ paidByCompanionId: null, shares }) as unknown as TravelExpenseSplit;

describe("travel_expense_split_save", () => {
  it("replaces the shares, and keeps the old ones when the new ones are refused", async () => {
    const { tripId, companions } = await tripWithCompanions(alice, 2);
    const expense = await newExpense(db, alice, 100);
    const sb = rpcClientAs(db, alice);
    const countShares = () =>
      count(db, "select count(*) n from travel_expense_split_shares where expense_id = $1", [expense]);

    await upsertExpenseSplit(
      sb,
      alice,
      tripId,
      expense,
      split([
        { companionId: companions[0]!, shareAmount: 40 },
        { companionId: companions[1]!, shareAmount: 60 },
      ])
    );
    expect(await countShares()).toBe(2);

    // A negative share breaks the check constraint part-way through.
    await expect(
      upsertExpenseSplit(
        sb,
        alice,
        tripId,
        expense,
        split([
          { companionId: companions[0]!, shareAmount: 10 },
          { companionId: companions[1]!, shareAmount: -5 },
        ])
      )
    ).rejects.toThrow();
    expect(await countShares()).toBe(2);

    await upsertExpenseSplit(sb, alice, tripId, expense, null);
    expect(await countShares()).toBe(0);
    expect(
      await count(db, "select count(*) n from travel_expense_splits where expense_id = $1", [expense])
    ).toBe(0);
  });

  it("refuses someone else's expense", async () => {
    const bob = await createUser(db);
    const { tripId } = await tripWithCompanions(bob, 0);
    const expense = await newExpense(db, alice, 50);
    await expect(
      upsertExpenseSplit(rpcClientAs(db, bob), bob, tripId, expense, split([]))
    ).rejects.toThrow("Expense not found");
  });
});

describe("household_unlink_partner", () => {
  it("removes the shared pool, ledger and goals and gives each member a solo household", async () => {
    const a = await createUser(db);
    const b = await createUser(db);
    const hh = await newHousehold(db, [a, b]);
    const pool = await newPool(db, hh, 0);
    await newGoal(db, { householdId: hh, name: "Wedding" });
    const mine = await newGoal(db, { ownerUserId: a, name: "Mine" });
    await db.query("update savings_goals set linked_pool_id = $1 where id = $2", [pool, mine]);
    await db.query(
      "insert into savings_transactions (user_id, household_id, pool_id, kind, amount, note) values ($1, $2, $3, 'deposit', 50, '')",
      [a, hh, pool]
    );

    const result = await unlinkPartner(serviceRoleClient(), a);
    expect(result).toMatchObject({
      householdId: hh,
      deletedPools: 1,
      deletedSharedGoals: 1,
      deletedPoolTransactions: 1,
    });
    expect(await count(db, "select count(*) n from households where id = $1", [hh])).toBe(0);
    const homes = await db.query<{ user_id: string; household_id: string }>(
      "select user_id, household_id from household_members where user_id = any($1)",
      [[a, b]]
    );
    expect(homes).toHaveLength(2);
    expect(homes[0]!.household_id).not.toBe(homes[1]!.household_id);
    expect(await count(db, "select count(*) n from savings_goals where id = $1", [mine])).toBe(1);
  });

  it("refuses when there is no partner, changing nothing", async () => {
    const solo = await createUser(db);
    const hh = await newHousehold(db, [solo]);
    await expect(unlinkPartner(serviceRoleClient(), solo)).rejects.toThrow("No partner linked");
    expect(await count(db, "select count(*) n from households where id = $1", [hh])).toBe(1);
  });

  it("can't be called by a signed-in user directly", async () => {
    const a = await createUser(db);
    const b = await createUser(db);
    await newHousehold(db, [a, b]);
    await expect(unlinkPartner(rpcClientAs(db, a), a)).rejects.toThrow();
  });
});

describe("reimbursement_record", () => {
  const record = (sb: SupabaseClient, args: Record<string, unknown>) =>
    callLedgerRpc<{ record_type: string; item: { id: string }; replayed: boolean }>(
      sb,
      "reimbursement_record",
      args,
      "099_multi_step_writes.sql"
    );

  it("deposits and records the benefit claim together; a retry with the same key records once", async () => {
    const acct = await newAccount(db, alice, 0);
    const benefit = await one<{ id: string }>(
      db,
      "insert into benefits (user_id, name) values ($1, 'Dental') returning id",
      [alice]
    );
    const expense = await newExpense(db, alice, 80);
    const sb = rpcClientAs(db, alice);
    const args = {
      p_user_id: alice,
      p_source_type: "expense",
      p_source_id: expense,
      p_amount: 80,
      p_ledger: { type: "savings", account_id: acct, occurred_at: "2026-11-20T02:00:00Z", note: "claim" },
      p_benefit: { benefit_id: benefit.id, claimed_at: "2026-11-18", note: "claim" },
      p_client_request_id: "reimb-1",
    };
    const first = await record(sb, args);
    const again = await record(sb, args);
    expect(first.replayed).toBe(false);
    expect(again.replayed).toBe(true);
    expect(again.item.id).toBe(first.item.id);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(80);
    expect(await count(db, "select count(*) n from benefit_claims where benefit_id = $1", [benefit.id])).toBe(1);
  });

  it("writes nothing when the benefit claim is refused", async () => {
    const acct = await newAccount(db, alice, 0);
    const expense = await newExpense(db, alice, 30);
    await expect(
      record(rpcClientAs(db, alice), {
        p_user_id: alice,
        p_source_type: "expense",
        p_source_id: expense,
        p_amount: 30,
        p_ledger: { type: "savings", account_id: acct, occurred_at: "2026-11-20T02:00:00Z", note: "" },
        p_benefit: { benefit_id: "00000000-0000-0000-0000-000000000000" },
        p_client_request_id: null,
      })
    ).rejects.toThrow();
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(0);
    expect(await count(db, "select count(*) n from savings_transactions where account_id = $1", [acct])).toBe(0);
  });

  it("card reimbursement: an income row on the card, once per key", async () => {
    const expense = await newExpense(db, alice, 25);
    const sb = rpcClientAs(db, alice);
    const args = {
      p_user_id: alice,
      p_source_type: "expense",
      p_source_id: expense,
      p_amount: 25,
      p_ledger: {
        type: "budget",
        row: { ledger: "Card", category: "Reimbursement", spent_at: "2026-11-20", note: "refund" },
      },
      p_benefit: null,
      p_client_request_id: "reimb-card-1",
    };
    const first = await record(sb, args);
    await record(sb, args);
    expect(first.record_type).toBe("budget");
    expect(
      await count(
        db,
        "select count(*) n from budget_transactions where source_record_id = $1 and transaction_type = 'income'",
        [expense]
      )
    ).toBe(1);
  });
});

describe("tax_income_extras_save", () => {
  it("replaces the year's lines, and keeps them when the new ones are refused", async () => {
    const sb = rpcClientAs(db, alice);
    const lines = () =>
      count(db, "select count(*) n from tax_income_extras where user_id = $1 and income_year = 2026", [alice]);
    await saveEstimateExtras(sb, alice, 2026, [
      { label: "Freelance", gross: 1000, employeeCpf: 0 },
      { label: "Rent", gross: 500, employeeCpf: 0 },
    ] as never);
    expect(await lines()).toBe(2);

    await expect(
      saveEstimateExtras(sb, alice, 2026, [
        { label: "OK", gross: 10, employeeCpf: 0 },
        { label: "Bad", gross: -1, employeeCpf: 0 },
      ] as never)
    ).rejects.toThrow();
    expect(await lines()).toBe(2);
  });
});
