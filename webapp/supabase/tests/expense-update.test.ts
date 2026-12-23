/**
 * DATA-05 (migration 097): editing an expense keeps its cash withdrawal or
 * card ledger row equal to it, in one transaction, through the real
 * updateExpenseWithLedger wrapper run as the signed-in user.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExpenseWithLedger, updateExpenseWithLedger } from "@/lib/expenses/expense-write";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, newAccount, newLoan, one } from "./fixtures";

let db: TestDb;
let alice: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

const row = (amount: number, extra: Record<string, unknown> = {}) => ({
  user_id: alice,
  amount,
  category: "Food",
  spent_at: "2026-11-18",
  spent_time: "12:30:00",
  note: "lunch",
  ...extra,
});

async function cashExpense(acct: string, amount: number) {
  const sb = rpcClientAs(db, alice);
  const { expense } = await createExpenseWithLedger(sb, alice, {
    row: row(amount),
    ledger: { type: "savings", account_id: acct, occurred_at: "2026-11-18T04:30:00.000Z", note: "lunch" },
  });
  return expense;
}

async function cardExpense(amount: number) {
  const sb = rpcClientAs(db, alice);
  const { expense } = await createExpenseWithLedger(sb, alice, {
    row: row(amount),
    ledger: {
      type: "budget",
      row: {
        ledger: "Card",
        category: "Food",
        amount,
        spent_at: "2026-11-18",
        spent_time: "12:30:00",
        note: "lunch",
        transaction_type: "expense",
      },
    },
  });
  return expense;
}

const withdrawal = (expenseId: string) =>
  one<{ amount: string; occurred_at: string; note: string }>(
    db,
    "select amount, occurred_at, note from savings_transactions where expense_id = $1",
    [expenseId]
  );
const cardRow = (expenseId: string) =>
  one<{ amount: string; spent_at: string; category: string; note: string }>(
    db,
    "select amount, spent_at::text, category, note from budget_transactions where expense_id = $1",
    [expenseId]
  );

describe("expense_update_with_ledger", () => {
  it("cash expense: a new amount moves the balance and the withdrawal with it", async () => {
    const acct = await newAccount(db, alice, 100);
    const e = await cashExpense(acct, 30);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(70);

    const sb = rpcClientAs(db, alice);
    const updated = await updateExpenseWithLedger(sb, alice, e.id, { amount: 45, note: "dinner" });
    expect(updated?.amount).toBe(45);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(55);
    const w = await withdrawal(e.id);
    expect(Number(w.amount)).toBe(-45);
    expect(w.note).toBe("dinner");

    await updateExpenseWithLedger(sb, alice, e.id, { amount: 10 });
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(90);
    expect(Number((await withdrawal(e.id)).amount)).toBe(-10);
  });

  it("cash expense: a new date moves the withdrawal's date (Singapore time)", async () => {
    const acct = await newAccount(db, alice, 100);
    const e = await cashExpense(acct, 5);
    await updateExpenseWithLedger(rpcClientAs(db, alice), alice, e.id, { spent_at: "2026-11-20", spent_time: "08:15:00" });
    const w = await withdrawal(e.id);
    expect(new Date(w.occurred_at).toISOString()).toBe("2026-11-20T00:15:00.000Z");
  });

  it("card expense: the card ledger row gets the new amount, date and category", async () => {
    const e = await cardExpense(20);
    await updateExpenseWithLedger(rpcClientAs(db, alice), alice, e.id, {
      amount: 25.5,
      spent_at: "2026-11-21",
      category: "Groceries",
    });
    const r = await cardRow(e.id);
    expect(Number(r.amount)).toBe(25.5);
    expect(r.spent_at).toBe("2026-11-21");
    expect(r.category).toBe("Groceries");
  });

  it("refuses zero and negative amounts and changes nothing", async () => {
    const acct = await newAccount(db, alice, 100);
    const e = await cashExpense(acct, 30);
    const sb = rpcClientAs(db, alice);
    await expect(updateExpenseWithLedger(sb, alice, e.id, { amount: 0 })).rejects.toThrow(
      "Amount must be a number above 0"
    );
    await expect(updateExpenseWithLedger(sb, alice, e.id, { amount: -50 })).rejects.toThrow(
      "Amount must be a number above 0"
    );
    // The database refuses it too, whoever calls it.
    await expect(
      db.asUser(alice, "select public.expense_update_with_ledger($1, $2, $3)", [alice, e.id, JSON.stringify({ amount: -50 })])
    ).rejects.toThrow("Amount must be a number above 0");
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(70);
  });

  it("refuses a raise the account can't cover, leaving expense and balance as they were", async () => {
    const acct = await newAccount(db, alice, 40);
    const e = await cashExpense(acct, 30);
    await expect(updateExpenseWithLedger(rpcClientAs(db, alice), alice, e.id, { amount: 80 })).rejects.toThrow(
      "Insufficient balance"
    );
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(10);
    const exp = await one<{ amount: string }>(db, "select amount from expenses where id = $1", [e.id]);
    expect(Number(exp.amount)).toBe(30);
  });

  it("refuses an amount change on a loan payment, but allows a note change", async () => {
    const loan = await newLoan(db, alice, 500);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(100, { auto_category: "debt", loan_id: loan }),
      loanId: loan,
    });
    await expect(updateExpenseWithLedger(sb, alice, expense.id, { amount: 120 })).rejects.toThrow(
      "Can't change the amount of a loan"
    );
    const ok = await updateExpenseWithLedger(sb, alice, expense.id, { note: "May" });
    expect(ok?.note).toBe("May");
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(400);
  });

  it("returns null for someone else's expense", async () => {
    const bob = await createUser(db);
    const acct = await newAccount(db, alice, 100);
    const e = await cashExpense(acct, 30);
    expect(await updateExpenseWithLedger(rpcClientAs(db, bob), bob, e.id, { amount: 1 })).toBeNull();
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(70);
  });
});
