import { describe, expect, it } from "vitest";
import {
  ageAtYearEnd,
  categoryYearAmount,
  earnedIncomeReliefForAge,
  employeeCpfRateForAge,
  estimateTax,
  grossUpTakeHome,
  type EstimateCategory,
  type TaxEstimateInput,
} from "@/lib/tax/estimate";

const salary: EstimateCategory = {
  id: "sal",
  name: "Salary",
  slug: "salary",
  taxable: true,
  total: 43_044, // take-home for 12 months: 53,805 gross less 20% employee CPF
  months: Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`),
};

const base: TaxEstimateInput = {
  yearOfAssessment: 2026,
  categories: [salary],
  options: {},
  extras: [],
  employeeCpfRate: 0.2,
  earnedIncomeRelief: 1_000,
  otherDeductions: [{ group: "donation", label: "Donations", amount: 53 }],
  rebate: 0,
};

describe("tax estimate", () => {
  it("grosses take-home salary back up and gives the same CPF as relief", () => {
    expect(grossUpTakeHome(43_044, 0.2)).toEqual({ gross: 53_805, cpf: 10_761 });
    const est = estimateTax(base);
    expect(est.income).toBe(53_805);
    expect(est.employeeCpf).toBe(10_761);
    expect(est.deductions).toBe(11_814);
    expect(est.chargeable).toBe(41_991);
    // Same as the YA 2026 notice.
    expect(est.tax).toBe(689.37);
    expect(est.monthly).toBe(57.45);
  });

  it("caps employee CPF at 20% of the 102,000 yearly ceiling", () => {
    expect(grossUpTakeHome(150_000, 0.2)).toEqual({ gross: 170_400, cpf: 20_400 });
  });

  it("ignores categories not marked taxable, and annualises when asked", () => {
    const partial: EstimateCategory = { ...salary, total: 28_696, months: salary.months.slice(4) }; // 8 months
    expect(categoryYearAmount(partial, true)).toBe(43_044);
    expect(categoryYearAmount(partial, false)).toBe(28_696);
    const est = estimateTax({
      ...base,
      categories: [partial, { id: "r", name: "Reimbursement", slug: "reimbursement", taxable: false, total: 999, months: ["2025-05"] }],
      options: { sal: { takeHome: true, annualise: true } },
    });
    expect(est.income).toBe(53_805);
    expect(est.incomeLines.map((l) => l.label)).not.toContain("Reimbursement");
  });

  it("adds payslip income not in the app at gross, with its CPF as relief", () => {
    // Jan–Apr from payslips (gross 4,545, employee CPF 909), May–Dec as take-home deposits.
    const mayToDec: EstimateCategory = { ...salary, total: 8 * 3_636, months: salary.months.slice(4) };
    const est = estimateTax({
      ...base,
      categories: [mayToDec, { id: "cc", name: "Content", slug: "x", taxable: true, total: 1_000, months: ["2025-07"] }],
      options: { cc: { takeHome: false, annualise: false } },
      extras: [{ label: "Salary Jan–Apr (payslips)", gross: 18_180, employeeCpf: 3_636 }],
    });
    // Salary not scaled up when extras exist: 8 × 3,636 / 0.8 = 36,360 gross, + 18,180 + 1,000.
    expect(est.income).toBe(36_360 + 18_180 + 1_000);
    expect(est.employeeCpf).toBe(7_272 + 3_636);
    expect(est.incomeLines.map((l) => l.label)).toContain("Salary Jan–Apr (payslips)");
  });

  it("caps deposits' CPF so deposits and payslips together stay under the ceiling", () => {
    const est = estimateTax({
      ...base,
      extras: [{ label: "Payslips", gross: 100_000, employeeCpf: 20_000 }],
    });
    expect(est.employeeCpf).toBe(20_400);
  });

  it("applies the rebate and the 80,000 relief cap", () => {
    expect(estimateTax({ ...base, rebate: 200 }).tax).toBe(489.37);
    const capped = estimateTax({
      ...base,
      otherDeductions: [{ group: "relief", label: "SRS", amount: 90_000 }],
    });
    expect(capped.reliefsCapped).toBe(true);
    expect(capped.reliefs).toBe(80_000);
  });

  it("uses age-based CPF rates and earned income relief", () => {
    expect(ageAtYearEnd("1996-08-01", 2026)).toBe(30);
    expect(ageAtYearEnd(undefined, 2026)).toBeNull();
    expect(employeeCpfRateForAge(30)).toBe(0.2);
    expect(employeeCpfRateForAge(58)).toBe(0.18);
    expect(earnedIncomeReliefForAge(30)).toBe(1_000);
    expect(earnedIncomeReliefForAge(57)).toBe(6_000);
    expect(earnedIncomeReliefForAge(61)).toBe(8_000);
  });
});
