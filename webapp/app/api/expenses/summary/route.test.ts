import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";

const h = vi.hoisted(() => ({
  client: null as unknown,
  savingsFails: false,
  captured: null as null | { expenses: unknown[]; imports: unknown[] },
}));

vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/supabase/authed", () => ({
  createAuthedSupabaseClient: async () => h.client,
}));
vi.mock("@/lib/budget/load", () => ({ loadBudgetLineRowsForMonth: async () => [] }));
vi.mock("@/lib/profile/load", () => ({
  loadIlpPolicies: async () => [],
  loadInsurancePolicies: async () => [],
}));
vi.mock("@/lib/loans/load", () => ({ loadLoans: async () => [] }));
vi.mock("@/lib/other-loans/load", () => ({ loadOtherLoans: async () => [] }));
vi.mock("@/lib/transactions/reimburse-totals", () => ({
  loadReimbursementTotals: async () => ({ expense: new Map(), budget: new Map() }),
}));
vi.mock("@/lib/savings/db-mappers", () => ({ mapExpense: (r: unknown) => r }));
vi.mock("@/lib/expenses/budget-summary", () => ({
  buildBudgetExpenseSummary: (
    _ym: string,
    _lines: unknown,
    expenses: unknown[],
    imports: unknown[]
  ) => {
    h.captured = { expenses, imports };
    return { categories: [], zeroAllocated: [], computedCategories: [], uncategorized: { spent: 0 } };
  },
}));

vi.mock("@/lib/savings/monthly-saved", () => ({
  loadMonthlySaved: async () => {
    if (h.savingsFails) throw new Error("boom");
    return { saved: 300, unlinkedGoals: 1 };
  },
}));

import { GET } from "./route";

describe("GET /api/expenses/summary (DATA-004)", () => {
  beforeEach(() => {
    h.captured = null;
    h.savingsFails = false;
  });

  it("passes every expense / import row for the month to the builder, past 1,000", async () => {
    const day = (i: number) => `2026-03-${String(1 + (i % 28)).padStart(2, "0")}`;
    h.client = createFakeReadSupabase({
      expenses: Array.from({ length: 1700 }, (_, i) => ({
        id: `e${String(i).padStart(5, "0")}`,
        user_id: "u1",
        amount: 1,
        spent_at: day(i),
      })),
      budget_transactions: Array.from({ length: 1100 }, (_, i) => ({
        id: `b${String(i).padStart(5, "0")}`,
        user_id: "u1",
        expense_id: null,
        transaction_type: "expense",
        amount: 1,
        spent_at: day(i),
      })),
    }).client;

    const res = await GET(new NextRequest("http://localhost/api/expenses/summary?ym=2026-03"));
    expect(res.status).toBe(200);
    expect(h.captured!.expenses).toHaveLength(1700);
    expect(h.captured!.imports).toHaveLength(1100);
  });

  it("returns the month's savings, and null rather than an error when they fail to load", async () => {
    h.client = createFakeReadSupabase({}).client;
    const get = async () =>
      GET(new NextRequest("http://localhost/api/expenses/summary?ym=2026-03"));
    expect((await (await get()).json()).savings).toEqual({ saved: 300, unlinkedGoals: 1 });

    h.savingsFails = true;
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).savings).toBeNull();
  });
});
