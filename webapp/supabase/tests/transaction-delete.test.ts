/**
 * DATA-07 follow-up (migration 100): deleting a transaction removes its
 * reimbursements and the transaction itself in one database transaction.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createExpenseWithLedger } from "@/lib/expenses/expense-write";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, count, newAccount, one } from "./fixtures";

let db: TestDb;
let alice: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

const MIGRATION = "100_transaction_delete_with_reimbursements.sql";

const del = (sb: SupabaseClient, recordType: string, id: string) =>
  callLedgerRpc<{ reimbursements: { id: string }[] }>(
    sb,
    "transaction_delete_with_reimbursements",
    { p_user_id: alice, p_record_type: recordType, p_record_id: id, p_credit_interest: {} },
    MIGRATION
  );

async function cashExpense(sb: SupabaseClient, acct: string, amount: number) {
  const { expense } = await createExpenseWithLedger(sb, alice, {
    row: { user_id: alice, amount, category: "Dental", spent_at: "2026-11-18", note: "" },
    ledger: { type: "savings", account_id: acct, occurred_at: "2026-11-18T04:00:00Z", note: "Dental" },
  });
  return expense;
}

async function reimburse(sb: SupabaseClient, sourceType: string, sourceId: string, acct: string, amount: number, benefitId?: string) {
  return callLedgerRpc<{ item: { id: string } }>(
    sb,
    "reimbursement_record",
    {
      p_user_id: alice,
      p_source_type: sourceType,
      p_source_id: sourceId,
      p_amount: amount,
      p_ledger: { type: "savings", account_id: acct, occurred_at: "2026-11-20T04:00:00Z", note: "claim" },
      p_benefit: benefitId ? { benefit_id: benefitId, claimed_at: "2026-11-18" } : null,
      p_client_request_id: null,
    },
    "099_multi_step_writes.sql"
  );
}

describe("transaction_delete_with_reimbursements", () => {
  it("expense: removes the reimbursement, its benefit claim, the expense and both balance changes", async () => {
    const acct = await newAccount(db, alice, 500);
    const benefit = await one<{ id: string }>(db, "insert into benefits (user_id, name) values ($1, 'Dental') returning id", [alice]);
    const sb = rpcClientAs(db, alice);
    const expense = await cashExpense(sb, acct, 100);
    await reimburse(sb, "expense", expense.id, acct, 80, benefit.id);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(480);

    const result = await del(sb, "expense", expense.id);
    expect(result.reimbursements).toHaveLength(1);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(500);
    expect(await count(db, "select count(*) n from expenses where id = $1", [expense.id])).toBe(0);
    expect(await count(db, "select count(*) n from benefit_claims where benefit_id = $1", [benefit.id])).toBe(0);
    expect(await count(db, "select count(*) n from savings_transactions where account_id = $1", [acct])).toBe(0);
  });

  it("changes nothing when one step is refused", async () => {
    // The reimbursement went into a second account that has since been spent,
    // so taking it back out would overdraw: the whole delete is refused.
    const spend = await newAccount(db, alice, 500);
    const into = await newAccount(db, alice, 0);
    const benefit = await one<{ id: string }>(db, "insert into benefits (user_id, name) values ($1, 'Optical') returning id", [alice]);
    const sb = rpcClientAs(db, alice);
    const expense = await cashExpense(sb, spend, 100);
    await reimburse(sb, "expense", expense.id, into, 80, benefit.id);
    await db.query("update user_savings_accounts set balance = 10 where id = $1", [into]);

    await expect(del(sb, "expense", expense.id)).rejects.toThrow("Insufficient balance");
    expect(await count(db, "select count(*) n from expenses where id = $1", [expense.id])).toBe(1);
    expect(await count(db, "select count(*) n from benefit_claims where benefit_id = $1", [benefit.id])).toBe(1);
    expect(await balanceOf(db, "user_savings_accounts", spend)).toBe(400);
    expect(await count(db, "select count(*) n from savings_transactions where account_id = $1", [into])).toBe(1);
  });

  it("card row: removes the row and its reimbursement together", async () => {
    const acct = await newAccount(db, alice, 0);
    const row = await one<{ id: string }>(
      db,
      `insert into budget_transactions (user_id, category, amount, spent_at, transaction_type)
       values ($1, 'Food', 40, '2026-11-18', 'expense') returning id`,
      [alice]
    );
    const sb = rpcClientAs(db, alice);
    await reimburse(sb, "budget", row.id, acct, 40);
    await del(sb, "budget", row.id);
    expect(await count(db, "select count(*) n from budget_transactions where id = $1", [row.id])).toBe(0);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(0);
  });

  it("cash row: removes only its reimbursements; the app deletes the row itself", async () => {
    const acct = await newAccount(db, alice, 300);
    const sb = rpcClientAs(db, alice);
    const tx = await one<{ id: string }>(
      db,
      "insert into savings_transactions (user_id, account_id, kind, amount, note) values ($1, $2, 'withdrawal', -50, '') returning id",
      [alice, acct]
    );
    await reimburse(sb, "savings", tx.id, acct, 50);
    await del(sb, "savings", tx.id);
    expect(await count(db, "select count(*) n from savings_transactions where id = $1", [tx.id])).toBe(1);
    expect(
      await count(db, "select count(*) n from savings_transactions where source_record_id = $1", [tx.id])
    ).toBe(0);
  });

  it("says Not found for a missing or someone else's transaction", async () => {
    const bob = await createUser(db);
    const acct = await newAccount(db, alice, 100);
    const expense = await cashExpense(rpcClientAs(db, alice), acct, 10);
    await expect(
      callLedgerRpc(
        rpcClientAs(db, bob),
        "transaction_delete_with_reimbursements",
        { p_user_id: bob, p_record_type: "expense", p_record_id: expense.id, p_credit_interest: {} },
        MIGRATION
      )
    ).rejects.toThrow("Not found");
    expect(await count(db, "select count(*) n from expenses where id = $1", [expense.id])).toBe(1);
  });
});
