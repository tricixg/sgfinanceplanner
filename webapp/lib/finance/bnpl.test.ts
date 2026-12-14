import { describe, expect, it } from "vitest";
import type { BnplPlan } from "@/lib/types";
import { bnplMonthlyForMonth } from "./bnpl";

function plan(p: Partial<BnplPlan>): BnplPlan {
  return { name: "x", totalAmount: 300, tenureMonths: 3, amount: 100, monthsPaid: 0, ...p };
}

describe("bnplMonthlyForMonth", () => {
  it("sums running plans", () => {
    expect(
      bnplMonthlyForMonth([plan({ id: "a" }), plan({ id: "b", amount: 50, monthsPaid: 2 })], "2026-12")
    ).toBe(150);
  });

  it("drops finished plans unless paid off this month", () => {
    const done = plan({ id: "a", monthsPaid: 3 });
    expect(bnplMonthlyForMonth([done], "2026-12")).toBe(0);
    expect(bnplMonthlyForMonth([done], "2026-12", new Set(["a"]))).toBe(100);
  });

  it("ignores plans added after the month", () => {
    const p = plan({ id: "a", createdAt: "2026-12-03T00:00:00Z" });
    expect(bnplMonthlyForMonth([p], "2026-11")).toBe(0);
    expect(bnplMonthlyForMonth([p], "2026-12")).toBe(100);
  });
});
