import { describe, expect, it } from "vitest";
import {
  canMoveToNextMonth,
  effectiveBudgetMonth,
  loadExpenseRowsForBudgetMonth,
} from "@/lib/expenses/budget-month";
import { buildBudgetExpenseSummary } from "@/lib/expenses/budget-summary";
import { mapExpense } from "@/lib/savings/db-mappers";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";

const row = (id: string, spent_at: string, amount: number, extra: object = {}) => ({
  id, user_id: "u1", spent_at, amount, category: "Food", budget_line_id: "food", note: "", created_at: "", ...extra,
});
const lines = [{ id: "food", category: "Food", amount: 100, lineType: "spend", sortOrder: 0 }];

describe("effectiveBudgetMonth", () => {
  it("is the spent month unless moved to exactly the next one", () => {
    expect(effectiveBudgetMonth({ spentAt: "2026-12-31" })).toBe("2026-12");
    expect(effectiveBudgetMonth({ spentAt: "2026-12-31", budgetMonth: "2027-01" })).toBe("2027-01");
    // The date was edited after the move.
    expect(effectiveBudgetMonth({ spentAt: "2026-10-05", budgetMonth: "2027-01" })).toBe("2026-10");
    expect(effectiveBudgetMonth({ spentAt: "2027-01-05", budgetMonth: "2027-01" })).toBe("2027-01");
  });

  it("only everyday expenses can move", () => {
    expect(canMoveToNextMonth({ autoCategory: null })).toBe(true);
    expect(canMoveToNextMonth({ autoCategory: "debt" })).toBe(false);
    expect(canMoveToNextMonth({ autoCategory: null, taxInstalmentId: "t1" })).toBe(false);
  });
});

describe("a moved expense in the budget summary", () => {
  const client = createFakeReadSupabase({
    expenses: [
      row("stay", "2026-12-05", 80),
      row("moved", "2026-12-20", 45, { budget_month: "2027-01" }),
      row("jan", "2027-01-03", 10),
      row("stale", "2026-11-02", 7, { budget_month: "2027-01" }),
    ],
  }).client;
  const food = async (ym: string) => {
    const rows = await loadExpenseRowsForBudgetMonth(client, "u1", ym);
    const s = buildBudgetExpenseSummary(ym, lines as never, rows.map(mapExpense), []);
    return { total: s.totals.spent, cat: s.categories[0] };
  };
  const ids = (xs: { id: string }[] = []) => xs.map((x) => x.id).sort();

  it("is listed but not counted in the month it was spent", async () => {
    const { total, cat } = await food("2026-12");
    expect([total, cat.spent, cat.remaining]).toEqual([80, 80, 20]);
    expect(ids(cat.expenses)).toEqual(["stay"]);
    expect(ids(cat.movedOut)).toEqual(["moved"]);
  });

  it("uses up the next month's budget, and nothing after that", async () => {
    const jan = await food("2027-01");
    expect([jan.total, jan.cat.spent]).toEqual([55, 55]);
    expect(ids(jan.cat.expenses)).toEqual(["jan", "moved"]);
    expect(ids(jan.cat.movedOut)).toEqual([]);
    expect((await food("2027-02")).total).toBe(0);
    expect((await food("2026-11")).total).toBe(7);
  });
});
