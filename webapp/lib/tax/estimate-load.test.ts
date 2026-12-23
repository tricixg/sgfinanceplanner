import { describe, expect, it } from "vitest";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";
import { loadEstimateCategories } from "./estimate-load";

// FIN-04: the tax estimate counts deposits by Singapore calendar year and month.
describe("loadEstimateCategories", () => {
  const deposit = (id: string, occurred_at: string, amount: number) => ({
    id,
    user_id: "u1",
    kind: "deposit",
    income_category_id: "cat-salary",
    source_record_id: null,
    amount,
    occurred_at,
  });

  const tables = {
    income_categories: [
      { id: "cat-salary", user_id: "u1", name: "Salary", slug: "salary", taxable: true, sort_order: 1 },
    ],
    savings_transactions: [
      // 23:30 SGT on 31 Dec 2026: year 2026, not 2027.
      deposit("d1", "2026-12-31T23:30:00+08:00", 1000),
      // 07:00 SGT on 1 Jan 2027: year 2027.
      deposit("d2", "2027-01-01T07:00:00+08:00", 5000),
      // 00:30 SGT on 1 Apr 2027, stored in UTC as 31 Mar: an April month.
      deposit("d3", "2027-03-31T16:30:00Z", 2000),
    ],
  };

  it("counts a deposit early on 1 January in the new year, and early on the 1st in that month", async () => {
    const f = createFakeReadSupabase(tables);
    const [salary] = await loadEstimateCategories(f.client, "u1", 2027);
    expect(salary.total).toBe(7000);
    expect(salary.months).toEqual(["2027-01", "2027-04"]);
  });

  it("leaves a late 31 December deposit in the old year", async () => {
    const f = createFakeReadSupabase(tables);
    const [salary] = await loadEstimateCategories(f.client, "u1", 2026);
    expect(salary.total).toBe(1000);
    expect(salary.months).toEqual(["2026-12"]);
  });
});
