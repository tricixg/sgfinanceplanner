/**
 * FIN-05 (migration 098): paying and then undoing always returns the
 * starting value, even when the payment was more than was owed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExpenseWithLedger, deleteExpenseWithLedger } from "@/lib/expenses/expense-write";
import { applyTransaction, deleteSavingsTransaction } from "@/lib/savings/ledger";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, newAccount, newBnpl, newGoal, newLoan } from "./fixtures";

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
  category: "Loan",
  spent_at: "2026-11-18",
  note: "",
  ...extra,
});

describe("loan payment undo (FIN-05)", () => {
  it("owe 100, pay 150, undo -> owe 100", async () => {
    const loan = await newLoan(db, alice, 100);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(150, { auto_category: "debt", loan_id: loan }),
      loanId: loan,
    });
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(0);
    await deleteExpenseWithLedger(sb, alice, expense.id);
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(100);
  });

  it("an ordinary payment still undoes in full", async () => {
    const loan = await newLoan(db, alice, 500);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(120, { auto_category: "debt", loan_id: loan }),
      loanId: loan,
    });
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(380);
    await deleteExpenseWithLedger(sb, alice, expense.id);
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(500);
  });

  it("a payment written before 098 (nothing stored) undoes the full amount, as before", async () => {
    const loan = await newLoan(db, alice, 400);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(100, { auto_category: "debt", loan_id: loan }),
      loanId: loan,
    });
    await db.query("update expenses set loan_applied_amount = null where id = $1", [expense.id]);
    await deleteExpenseWithLedger(sb, alice, expense.id);
    expect(await balanceOf(db, "loans", loan, "outstanding")).toBe(400);
  });
});

describe("BNPL payment undo (FIN-05)", () => {
  it("a month past the tenure isn't counted, so undo leaves months paid as they were", async () => {
    const plan = await newBnpl(db, alice, 6, 6);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(100, { auto_category: "bnpl", bnpl_id: plan }),
      bnplId: plan,
    });
    expect(await balanceOf(db, "bnpl_plans", plan, "months_paid")).toBe(6);
    await deleteExpenseWithLedger(sb, alice, expense.id);
    expect(await balanceOf(db, "bnpl_plans", plan, "months_paid")).toBe(6);
  });

  it("an ordinary month still undoes", async () => {
    const plan = await newBnpl(db, alice, 6, 2);
    const sb = rpcClientAs(db, alice);
    const { expense } = await createExpenseWithLedger(sb, alice, {
      row: row(100, { auto_category: "bnpl", bnpl_id: plan }),
      bnplId: plan,
    });
    expect(await balanceOf(db, "bnpl_plans", plan, "months_paid")).toBe(3);
    await deleteExpenseWithLedger(sb, alice, expense.id);
    expect(await balanceOf(db, "bnpl_plans", plan, "months_paid")).toBe(2);
  });
});

describe("savings goal undo (FIN-05)", () => {
  it("goal 30, withdraw 50 (stops at 0), undo -> goal 30", async () => {
    const acct = await newAccount(db, alice, 200);
    const goal = await newGoal(db, { ownerUserId: alice, saved: 30 });
    const sb = rpcClientAs(db, alice);
    const tx = await applyTransaction(sb, { userId: alice, accountId: acct, amount: -50, goalId: goal });
    expect(await balanceOf(db, "savings_goals", goal, "saved_amount")).toBe(0);
    await deleteSavingsTransaction(sb, alice, tx.id);
    expect(await balanceOf(db, "savings_goals", goal, "saved_amount")).toBe(30);
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(200);
  });

  it("an ordinary deposit still undoes in full", async () => {
    const acct = await newAccount(db, alice, 0);
    const goal = await newGoal(db, { ownerUserId: alice, saved: 10 });
    const sb = rpcClientAs(db, alice);
    const tx = await applyTransaction(sb, { userId: alice, accountId: acct, amount: 40, goalId: goal });
    expect(await balanceOf(db, "savings_goals", goal, "saved_amount")).toBe(50);
    await deleteSavingsTransaction(sb, alice, tx.id);
    expect(await balanceOf(db, "savings_goals", goal, "saved_amount")).toBe(10);
  });
});
