import { describe, expect, it } from "vitest";
import { createEmptyState } from "@/lib/finance/defaults";
import type { DashboardState } from "@/lib/types";
import { defaultFirePlan } from "./plan";
import { ageFromDob, buildFireSnapshot, type WealthInput } from "./snapshot";

const WEALTH: WealthInput = {
  port: 100_000,
  fundsVal: 20_000,
  ilpSpendable: 5_000,
  ilpLocked: 15_000,
  cash: 50_000,
  liab: 8_000,
  cpf: 0,
};

function state(patch: Partial<DashboardState> = {}): DashboardState {
  return { ...createEmptyState(), oa: 60_000, sa: 30_000, ma: 25_000, monthlySal: 7_000, ...patch };
}

const SPENDING = {
  monthlyAvg: 3_000,
  monthlyIncomeAvg: 6_000,
  savingsRate: 0.5,
  activeMonths: 12,
  byCategory: [
    { id: "food", label: "Food", monthly: 1_000 },
    { id: "rent", label: "Rent", monthly: 2_000 },
  ],
  periodLabel: "Dec 2025 – Nov 2026",
};

describe("ageFromDob", () => {
  it("returns fractional age in whole months", () => {
    expect(ageFromDob("1990-06-15", "2026-12-07")).toBeCloseTo(36 + 5 / 12, 8);
    expect(ageFromDob("1990-06-07", "2026-12-07")).toBeCloseTo(36.5, 8);
    expect(ageFromDob("", "2026-12-07")).toBeNull();
    expect(ageFromDob("2030-01-01", "2026-12-07")).toBeNull();
  });
});

describe("buildFireSnapshot", () => {
  it("separates accessible from restricted assets", () => {
    const s = buildFireSnapshot({
      state: state({ dateOfBirth: "1992-03-01" }),
      wealth: WEALTH,
      spending: SPENDING,
      plan: defaultFirePlan(),
      todayYmd: "2026-12-07",
      budgetMonthlyInvest: 1_500,
    });
    // 6 months × $3,000 kept as an emergency reserve; liabilities netted off.
    expect(s.accessible.emergencyReserve).toBe(18_000);
    expect(s.accessible.cashAboveReserve).toBe(32_000);
    expect(s.accessible.total).toBe(100_000 + 20_000 + 5_000 + 32_000 - 8_000);
    // CPF, SRS and locked ILP are never accessible.
    expect(s.restricted.total).toBe(60_000 + 30_000 + 25_000 + 15_000);
    expect(s.netWorth).toBe(100_000 + 20_000 + 5_000 + 15_000 + 50_000 - 8_000 + 115_000);
    expect(s.cohortYear).toBe(2047);
    expect(s.age.source).toBe("actual");
    expect(s.monthlyContribution).toMatchObject({ value: 1_500, source: "budget" });
    expect(s.spendingCategories.source).toBe("actual");
    expect(s.savingsRate.value).toBe(0.5);
  });

  it("labels missing data as missing, and uses manual inputs when given", () => {
    const plan = { ...defaultFirePlan(), manualAge: 40, monthlyContribution: 900 };
    const s = buildFireSnapshot({
      state: state({ oa: 0, sa: 0, ma: 0, monthlySal: 0 }),
      wealth: { ...WEALTH, port: 0, fundsVal: 0, ilpSpendable: 0, ilpLocked: 0, cash: 0, liab: 0 },
      spending: null,
      plan,
      todayYmd: "2026-12-07",
      budgetMonthlyInvest: 0,
    });
    expect(s.age).toMatchObject({ value: 40, source: "manual" });
    expect(s.monthlyContribution).toMatchObject({ value: 900, source: "manual" });
    expect(s.spendingCategories.source).toBe("missing");
    expect(s.cpf.source).toBe("missing");
    expect(s.savingsRate.value).toBeNull();
    expect(s.accessible.total).toBe(0);
  });

  it("falls back to Budget lines when no spending is recorded", () => {
    const s = buildFireSnapshot({
      state: state({ budget: [{ cat: "Groceries", amt: 600, type: "spend" }, { cat: "Investing", amt: 1000, type: "invest" }] }),
      wealth: WEALTH,
      spending: { ...SPENDING, activeMonths: 0, monthlyAvg: 0, byCategory: [] },
      plan: defaultFirePlan(),
      todayYmd: "2026-12-07",
      budgetMonthlyInvest: 1_000,
    });
    expect(s.spendingCategories.source).toBe("budget");
    expect(s.spendingCategories.value.map((c) => c.label)).toEqual(["Groceries"]);
  });

  it("only shows sample figures when explicitly turned on, and labels every one", () => {
    const s = buildFireSnapshot({
      state: state(),
      wealth: WEALTH,
      spending: SPENDING,
      plan: { ...defaultFirePlan(), useSampleData: true },
      todayYmd: "2026-12-07",
      budgetMonthlyInvest: 0,
    });
    expect(s.isSample).toBe(true);
    expect(s.age.source).toBe("sample");
    expect(s.cpf.source).toBe("sample");
    expect(s.spendingCategories.source).toBe("sample");
  });
});
