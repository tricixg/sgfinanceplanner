import { describe, expect, it } from "vitest";
import { ilpAsPolicy, premiumsPaid } from "@/lib/insurance/premiums-paid";
import { defaultIlpPolicy } from "@/lib/finance/ilp";
import type { InsurancePolicy, Loan } from "@/lib/types";

const monthly: InsurancePolicy = {
  name: "Term", insurer: "", notes: "", monthlyPremium: 50, deductionDay: 2, startDate: "2025-04-29",
};
const base = { addedOn: "2026-05-23", today: "2026-08-10", payments: [] };
const pay = (...dates: string[]) => dates.map((spentAt) => ({ spentAt, amount: 49 }));

describe("premiumsPaid", () => {
  it("counts each due date before the app, then the recorded amounts", () => {
    // 2 May 2025 to 2 May 2026 is 13 due dates.
    expect(premiumsPaid(monthly, { ...base, payments: pay("2026-06-02", "2026-07-02", "2026-08-02") })).toEqual({
      total: 13 * 50 + 3 * 49, recordedCount: 3, assumedCount: 13, paidBefore: null, missing: [],
    });
  });

  it("lists due dates in the app with no payment, and ignores ones not due yet", () => {
    const r = premiumsPaid(monthly, { ...base, today: "2026-08-01", payments: pay("2026-06-02", "2026-08-02") });
    expect(r).toMatchObject({ recordedCount: 1, missing: ["2026-07-02"] });
  });

  it("uses a backfilled payment instead of the assumed one", () => {
    const r = premiumsPaid(monthly, { ...base, today: "2026-05-30", payments: pay("2026-05-02") });
    expect([r.assumedCount, r.total]).toEqual([12, 12 * 50 + 49]);
  });

  it("counts a yearly premium in full when an instalment plan paid it, but not the next renewal", () => {
    const yearly: InsurancePolicy = { ...monthly, deductionDay: undefined, monthlyPremium: 0, frequency: "yearly", premiumAmount: 1000 };
    const loan: Loan = { id: "l", name: "", card: "", monthly: 1, out: 1, end: "2027-04" };
    expect(premiumsPaid(yearly, { ...base, loan, today: "2026-12-29" })).toMatchObject({ total: 2000, missing: [] });
    expect(premiumsPaid(yearly, { ...base, loan, today: "2027-05-01" }).missing).toEqual(["2027-04-29"]);
    const next = { ...loan, end: "2028-04" };
    expect(premiumsPaid(yearly, { ...base, loan: next, today: "2027-05-01" })).toMatchObject({ total: 3000, missing: [] });
  });

  it("uses the typed total for the time before the app", () => {
    const p = { ...monthly, paidBeforeAmount: 300 };
    const r = premiumsPaid(p, { ...base, today: "2026-07-03", payments: pay("2026-05-02", "2026-06-02") });
    expect(r).toMatchObject({ total: 300 + 49, recordedCount: 1, assumedCount: 0, missing: ["2026-07-02"] });
  });

  it("only counts recorded payments without a start date", () => {
    const r = premiumsPaid({ ...monthly, startDate: null }, { ...base, today: "2026-06-03", payments: pay("2026-06-02") });
    expect(r).toEqual({ total: 49, recordedCount: 1, assumedCount: 0, paidBefore: null, missing: [] });
  });

  it("starts an ILP the month after its start month", () => {
    const ilp = { ...defaultIlpPolicy(), monthlyPremium: 300, policyStartYm: "2024-08", deductionDay: 2 };
    expect(premiumsPaid(ilpAsPolicy(ilp), { ...base, today: "2026-05-22" }).total).toBe(21 * 300);
  });
});
