import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { planFeeExpense } from "@/lib/miles/fee-expense";

vi.mock("@/lib/budget/load", () => ({
  loadBudgetLineRowsForMonth: async () => [
    { id: "fees", category: "Tax & Misc Fees", amount: 0, lineType: "fixed", sortOrder: 0 },
    { id: "inv", category: "Investing", amount: 0, lineType: "invest", sortOrder: 1 },
  ],
}));
vi.mock("@/lib/expenses/auto-payment", () => ({
  loadFinancialAccount: async (_s: unknown, _u: string, id: string) =>
    ({
      card: { id: "card", accountType: "credit_card", savingsAccountId: null, name: "My Card" },
      cash: { id: "cash", accountType: "cash", savingsAccountId: "sav", name: "Cash" },
    })[id] ?? null,
}));

const plan = (over: Record<string, unknown> = {}) =>
  planFeeExpense({} as SupabaseClient, "u", "dbs", {
    amount: 27.25, financialAccountId: "card", category: "tax & misc fees", spentAt: "2026-12-28", ...over,
  });

describe("planFeeExpense", () => {
  it("builds the expense and the chosen card's ledger row", async () => {
    const p = await plan();
    expect(p.fee).toBe(27.25);
    expect(p.expense).toMatchObject({
      category: "Tax & Misc Fees", budget_line_id: "fees", financial_account_id: "card", spent_at: "2026-12-28",
      note: "DBS points to KrisFlyer conversion fee",
    });
    expect(p.ledger).toMatchObject({
      type: "budget",
      row: { ledger: "My Card", financial_account_id: "card", amount: 27.25, spent_at: "2026-12-28", spent_time: "12:00:00" },
    });
  });

  it("refuses a missing fee, date, card or category", async () => {
    await expect(plan({ amount: 0 })).rejects.toThrow("Enter a conversion fee above 0");
    await expect(plan({ spentAt: "" })).rejects.toThrow("Pick the date the fee was charged");
    await expect(plan({ financialAccountId: "" })).rejects.toThrow("Pick the card the fee was charged to");
    await expect(plan({ financialAccountId: "cash" })).rejects.toThrow("Pick the card the fee was charged to");
    await expect(plan({ category: "Investing" })).rejects.toThrow("Pick a budget category for the fee");
  });
});
