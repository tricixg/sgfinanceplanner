import { describe, expect, it } from "vitest";
import {
  coverTotals,
  insurancePremiumDue,
  nextPremium,
  policyAlerts,
  policyProblem,
  withBudgetPremium,
  yearlyPremium,
} from "@/lib/insurance/policy";
import { insuranceDetailsFromRow, insuranceDetailsToRow } from "@/lib/insurance/mappers";
import { getRecurringCalendarEvents } from "@/lib/recurring/calendar-events";
import { buildRecurringRows } from "@/lib/recurring/build-rows";
import { mapExpense } from "@/lib/savings/db-mappers";
import type { DashboardState, InsurancePolicy, Loan } from "@/lib/types";

const monthly: InsurancePolicy = {
  id: "m", name: "Term", insurer: "", monthlyPremium: 50, notes: "", deductionDay: 2,
};
const yearly: InsurancePolicy = withBudgetPremium({
  id: "y", name: "CI", insurer: "", monthlyPremium: 0, notes: "",
  frequency: "yearly", premiumAmount: 1200, startDate: "2025-04-29",
});
const loan: Loan = { id: "l1", name: "Plan", card: "", monthly: 100, out: 400, end: "2027-04" };
const viaPlan = withBudgetPremium({ ...yearly, instalmentLoanId: "l1" });

describe("budget premium", () => {
  it("spreads a yearly bill and leaves a policy without details unchanged", () => {
    expect(yearly.monthlyPremium).toBe(100);
    expect(withBudgetPremium(monthly).monthlyPremium).toBe(50);
  });

  it("is zero while an instalment plan pays, but the yearly cost still shows", () => {
    expect(viaPlan.monthlyPremium).toBe(0);
    expect(yearlyPremium(viaPlan)).toBe(1200);
  });

  it("is zero once ended", () => {
    const ended = withBudgetPremium({ ...monthly, ended: true });
    expect([ended.monthlyPremium, yearlyPremium({ ...yearly, ended: true })]).toEqual([0, 0]);
  });

  it("comes back at the billed amount when the plan is unlinked", () => {
    expect(withBudgetPremium({ ...viaPlan, instalmentLoanId: null }).monthlyPremium).toBe(100);
  });
});

describe("premium due in a month", () => {
  it("bills a yearly policy in full in its month only", () => {
    expect(insurancePremiumDue(yearly, "2027-04")).toBe(1200);
    expect(insurancePremiumDue(yearly, "2027-05")).toBe(0);
    expect(insurancePremiumDue(monthly, "2027-05")).toBe(50);
    expect(insurancePremiumDue(viaPlan, "2027-04")).toBe(0);
  });

  it("feeds Recurring and the calendar", () => {
    const rows = (ym: string) =>
      buildRecurringRows(ym, [], [monthly, yearly, viaPlan], [], [], [], [], new Map()).map((r) => [
        r.sourceId, r.amount, r.deductionDay,
      ]);
    expect(rows("2027-04")).toEqual([["m", 50, 2], ["y", 1200, 29]]);
    expect(rows("2027-05")).toEqual([["m", 50, 2]]);
    const S = { loans: [], ilpPolicies: [], insurancePolicies: [yearly] } as unknown as DashboardState;
    expect(getRecurringCalendarEvents(S, "2027-04")).toMatchObject([{ day: 29, amount: 1200 }]);
    expect(getRecurringCalendarEvents(S, "2027-05")).toEqual([]);
  });

  it("clamps the day in short months and uses a known new price", () => {
    const q = withBudgetPremium({
      ...yearly, frequency: "quarterly", premiumAmount: 30, startDate: "2025-11-30",
      premiumChangeOn: "2027-02-01", premiumChangeAmount: 40,
    });
    expect(nextPremium(q, "2027-01-01")).toEqual({ date: "2027-02-28", amount: 40 });
    expect(insurancePremiumDue(q, "2027-02")).toBe(40);
  });
});

describe("next premium", () => {
  it("includes today, rolls to the next period, and stops after the last one", () => {
    expect(nextPremium(yearly, "2027-04-29")?.date).toBe("2027-04-29");
    expect(nextPremium(yearly, "2027-04-30")?.date).toBe("2028-04-29");
    expect(nextPremium(monthly, "2026-12-29")?.date).toBe("2027-01-02");
    expect(nextPremium({ ...yearly, premiumEndDate: "2027-04-29" }, "2027-04-30")).toBeNull();
  });
});

describe("alerts", () => {
  const kinds = (p: InsurancePolicy, today: string, loans = [loan]) =>
    policyAlerts(p, loans, today).map((a) => a.kind);

  it("is quiet while the plan runs, then flags the renewal and the finished plan", () => {
    expect(kinds(viaPlan, "2026-12-29")).toEqual([]);
    expect(kinds(viaPlan, "2027-04-01")).toEqual(["renewal"]);
    expect(kinds(viaPlan, "2027-05-01")).toEqual(["plan-finished"]);
  });

  it("flags a deleted plan, a passed price change and expired cover", () => {
    expect(kinds({ ...viaPlan, instalmentLoanId: null }, "2026-12-29")).toEqual(["plan-missing"]);
    expect(kinds({ ...monthly, premiumChangeOn: "2026-01-01", premiumChangeAmount: 60 }, "2026-12-29")).toEqual(["price-passed"]);
    expect(kinds({ ...monthly, endDate: "2026-01-01" }, "2026-12-29")).toEqual(["expired"]);
  });
});

it("cover counts only policies in force", () => {
  const benefits = [{ kind: "death" as const, label: "", amount: 1000 }];
  const total = coverTotals(
    [
      { ...monthly, benefits },
      { ...monthly, benefits, ended: true },
      { ...monthly, benefits, endDate: "2020-01-01" },
    ],
    "2026-12-29"
  );
  expect(total.death).toBe(1000);
});

it("asks for a start date on non-monthly bills", () => {
  expect(policyProblem({ ...yearly, startDate: null })).toMatch(/start date/);
  expect(policyProblem(yearly)).toBeNull();
});

describe("saving details", () => {
  it("does not write fields an old tab leaves out, but writes cleared ones", () => {
    expect(insuranceDetailsToRow(monthly)).toEqual({});
    expect(insuranceDetailsToRow({ ...monthly, startDate: null, instalmentLoanId: null })).toEqual({
      start_date: null,
      instalment_loan_id: null,
    });
  });

  it("drops malformed cover and reads rows from before the migration", () => {
    const row = insuranceDetailsFromRow({ benefits: [{ kind: "x", amount: 1 }, { kind: "death", amount: "5" }] });
    expect(row.benefits).toEqual([{ kind: "death", label: "", amount: 5 }]);
    expect(row).toMatchObject({ frequency: "monthly", policyType: "other", premiumAmount: null });
  });
});

it("shows payments saved under the old ME label as one category", () => {
  expect(mapExpense({ category: "Insurance premiums (from ME)" }).category).toBe("Insurance premiums");
});
