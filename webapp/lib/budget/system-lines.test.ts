/** Renaming Travel or Tax & Misc Fees keeps trips, fees and tax attached to them. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBudgetData, saveBudgetMonth } from "@/lib/budget/load";
import { systemExpenseCategory, systemKeyForName } from "@/lib/budget/system-lines";
import { currentYm } from "@/lib/finance/helpers";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { ensureTravelBudgetLine } from "@/lib/travel/budget-line";
import { listAllTravelExpenses } from "@/lib/travel/load";

const U = "u1";
const YM = currentYm();
const TRAVEL = "00000000-0000-4000-9000-000000000001";
const TAX = "00000000-0000-4000-9000-000000000002";

beforeEach(() => void vi.spyOn(console, "info").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const expense = (id: string, category: string, budget_line_id: string | null, auto_category: string | null = null) => ({
  id, user_id: U, category, budget_line_id, auto_category, amount: 10, note: "Perth - Food", spent_at: "2026-02-10",
});

function setup() {
  return createFakeSupabase({
    budget_lines: [
      { id: TRAVEL, user_id: U, category: "Travel", line_type: "spend", sort_order: 0, system_key: "travel" },
      { id: TAX, user_id: U, category: "Tax & Misc Fees", line_type: "spend", sort_order: 1, system_key: "tax_misc" },
    ],
    budget_months: [{ user_id: U, month: YM }],
    budget_line_months: [
      { id: "m1", user_id: U, budget_line_id: TRAVEL, month: YM, amount: 0, sort_order: 0 },
      { id: "m2", user_id: U, budget_line_id: TAX, month: YM, amount: 0, sort_order: 1 },
    ],
    expenses: [
      expense("linked", "Travel", TRAVEL),
      expense("unlinked", "Travel", null),
      expense("food", "Food", null),
    ],
    tax_assessments: [{ id: "ya", user_id: U, budget_category: "Tax & Misc Fees" }],
  });
}
type Fake = ReturnType<typeof setup>;
const rename = (f: Fake) =>
  saveBudgetMonth(f.client, U, YM, [
    { id: TRAVEL, cat: "Holidays", amt: 0, type: "spend" },
    { id: TAX, cat: "Government", amt: 0, type: "spend" },
  ]);
const tripIds = async (f: Fake) => (await listAllTravelExpenses(f.client, U)).map((e) => e.id);

describe("renaming the app's own categories", () => {
  it("keeps past trip spending in its trips, under the new name", async () => {
    const f = setup();
    expect(await tripIds(f)).toEqual(["linked", "unlinked"]);
    await rename(f);
    expect(await tripIds(f)).toEqual(["linked", "unlinked"]);
    expect(f.table("expenses").map((e) => e.category)).toEqual(["Holidays", "Holidays", "Food"]);
  });

  it("files new trip spending and fees under the renamed categories", async () => {
    const f = setup();
    await rename(f);
    expect(await systemExpenseCategory(f.client, U, "travel")).toEqual({ category: "Holidays", budget_line_id: TRAVEL });
    expect(await systemExpenseCategory(f.client, U, "tax_misc")).toEqual({ category: "Government", budget_line_id: TAX });
  });

  it("moves saved tax years to the new name", async () => {
    const f = setup();
    await rename(f);
    expect(f.table("tax_assessments")[0].budget_category).toBe("Government");
  });

  it("doesn't add a second Travel when the Travel page opens", async () => {
    const f = setup();
    await rename(f);
    await ensureTravelBudgetLine(f.client, U);
    expect(f.table("budget_lines").map((l) => l.category)).toEqual(["Holidays", "Government"]);
  });

  it("survives removing the renamed category: its spending stays linked and it comes back", async () => {
    const f = setup();
    await rename(f);
    await saveBudgetMonth(f.client, U, YM, [{ id: TAX, cat: "Government", amt: 0, type: "spend" }]);
    expect((await loadBudgetData(f.client, U)).months[YM].map((l) => l.id)).toEqual([TAX]);
    expect(await tripIds(f)).toEqual(["linked", "unlinked"]);
    await ensureTravelBudgetLine(f.client, U);
    expect((await loadBudgetData(f.client, U)).months[YM].map((l) => l.cat)).toEqual(["Government", "Holidays"]);
  });

  it("drops a trip expense the user moves to another category", async () => {
    const f = setup();
    Object.assign(f.table("expenses")[0], { category: "Food", budget_line_id: null });
    expect(await tripIds(f)).toEqual(["unlinked"]);
  });
});

describe("taking the key", () => {
  it("gives it to a line the user names Tax & Misc Fees, once", async () => {
    const f = createFakeSupabase({});
    await saveBudgetMonth(f.client, U, YM, [
      { cat: "tax & misc fees", amt: 0, type: "spend" },
      { cat: "Tax & Misc Fees", amt: 0, type: "fixed" },
      { cat: "Food", amt: 0, type: "spend" },
    ]);
    expect(f.table("budget_lines").map((l) => l.system_key ?? null)).toEqual(["tax_misc", null, null]);
  });
  it("only for spending lines", () => {
    expect(systemKeyForName(" travel", "fixed")).toBe("travel");
    expect(systemKeyForName("Travel", "invest")).toBeNull();
  });
});
