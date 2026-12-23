/**
 * DATA-06: PostgREST stops at 1,000 rows without an error, so transaction
 * totals must page. The fake caps every response at 1,000 rows like PostgREST.
 */
import { describe, expect, it } from "vitest";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";
import { sumSavingsTransactionAmounts } from "@/lib/savings/ledger";
import { sumBudgetTransactionAmounts } from "@/lib/budget/transactions";
import { sumExpenseAmountsForTransactions } from "@/lib/expenses/list-for-transactions";

const N = 1001;
const id = (p: string, i: number) => `${p}${String(i).padStart(5, "0")}`;

describe("transaction totals past 1,000 rows (DATA-06)", () => {
  it("sums every savings row", async () => {
    const f = createFakeReadSupabase({
      savings_transactions: Array.from({ length: N }, (_, i) => ({
        id: id("s", i),
        user_id: "u1",
        account_id: "acct-1",
        expense_id: null,
        amount: 2,
        occurred_at: "2026-03-01T00:00:00",
      })),
    });
    expect(await sumSavingsTransactionAmounts(f.client, { accountId: "acct-1" })).toBe(2 * N);
  });

  it("sums every card / budget row", async () => {
    const f = createFakeReadSupabase({
      budget_transactions: Array.from({ length: N }, (_, i) => ({
        id: id("b", i),
        user_id: "u1",
        expense_id: null,
        category: "Food",
        transaction_type: "expense",
        amount: 3,
        spent_at: "2026-03-01",
      })),
    });
    expect(await sumBudgetTransactionAmounts(f.client, "u1")).toBe(-3 * N);
  });

  it("sums every expense row", async () => {
    const f = createFakeReadSupabase({
      expenses: Array.from({ length: N }, (_, i) => ({
        id: id("e", i),
        user_id: "u1",
        category: "Food",
        amount: 5,
        spent_at: "2026-03-01",
      })),
    });
    expect(await sumExpenseAmountsForTransactions(f.client, "u1", { category: "Food" })).toBe(-5 * N);
  });
});
