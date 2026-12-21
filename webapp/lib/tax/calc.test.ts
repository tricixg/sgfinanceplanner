import { describe, expect, it } from "vitest";
import {
  buildInstalmentPlan,
  chargeableIncome,
  computeResidentTax,
  estimatedTaxPayable,
  instalmentsTotal,
  paidTotal,
  taxRowsForMonth,
} from "@/lib/tax/calc";
import type { TaxAssessment } from "@/lib/tax/types";

const ya2026: TaxAssessment = {
  id: "a1",
  yearOfAssessment: 2026,
  incomeLines: [{ label: "Employment", amount: 53_805 }],
  deductionLines: [
    { group: "donation", label: "Donations", amount: 53 },
    { group: "relief", label: "Earned Income", amount: 1_000 },
    { group: "relief", label: "Provident Fund/ Life Insurance", amount: 10_761 },
  ],
  rebate: 0,
  taxPayable: 689.37,
  dueDate: "2026-05-26",
  paymentMethod: "giro",
  deductionDay: 6,
  defaultFinancialAccountId: null,
  budgetCategory: "Tax",
  notes: "",
  instalments: [],
};

describe("tax calc", () => {
  it("matches the YA 2026 notice of assessment", () => {
    expect(chargeableIncome(ya2026)).toBe(41_991);
    const { lines, grossTax } = computeResidentTax(41_991, 2026);
    expect(lines).toEqual([
      { label: "First 40,000.00", tax: 550 },
      { label: "Next 1,991.00 @ 7%", tax: 139.37 },
    ]);
    expect(grossTax).toBe(689.37);
    expect(estimatedTaxPayable(ya2026)).toBe(689.37);
  });

  it("applies the rebate and never goes below zero", () => {
    expect(estimatedTaxPayable({ ...ya2026, rebate: 200 })).toBe(489.37);
    expect(estimatedTaxPayable({ ...ya2026, rebate: 5000 })).toBe(0);
  });

  it("is zero up to 20,000 and uses the top YA 2024 bands", () => {
    expect(computeResidentTax(20_000, 2026).grossTax).toBe(0);
    expect(computeResidentTax(1_200_000, 2026).grossTax).toBe(
      computeResidentTax(1_000_000, 2026).grossTax + 48_000
    );
    expect(computeResidentTax(400_000, 2023).grossTax).toBe(
      computeResidentTax(320_000, 2023).grossTax + 17_600
    );
  });

  it("splits a GIRO plan like IRAS (last instalment takes the difference)", () => {
    const plan = buildInstalmentPlan(689.37, 12, "2026-05");
    expect(plan).toHaveLength(12);
    expect(plan[0]).toEqual({ seq: 1, dueMonth: "2026-05", amount: 57.45 });
    expect(plan[10].amount).toBe(57.45);
    expect(plan[11]).toEqual({ seq: 12, dueMonth: "2027-04", amount: 57.42 });
    expect(instalmentsTotal(plan)).toBe(689.37);
  });

  it("lists the month's instalments with their payment", () => {
    const withPlan: TaxAssessment = {
      ...ya2026,
      instalments: buildInstalmentPlan(689.37, 12, "2026-05").map((i) => ({
        ...i,
        id: `i${i.seq}`,
        payment:
          i.seq <= 8
            ? { expenseId: `e${i.seq}`, spentAt: `${i.dueMonth}-06`, amount: i.amount, financialAccountId: null, accountName: null }
            : null,
      })),
    };
    expect(paidTotal(withPlan.instalments)).toBe(459.6);
    const jan = taxRowsForMonth([withPlan], "2027-01");
    expect(jan).toHaveLength(1);
    expect(jan[0]).toMatchObject({ seq: 9, count: 12, amount: 57.45, payment: null, deductionDay: 6 });
    expect(taxRowsForMonth([withPlan], "2027-05")).toEqual([]);
  });
});

describe("marked paid", () => {
  it("counts a marked instalment as paid at its amount", () => {
    const list = [
      { seq: 1, dueMonth: "2026-05", amount: 57.45, markedPaidOn: "2026-05-06" },
      { seq: 2, dueMonth: "2026-06", amount: 57.45, payment: { expenseId: "e", spentAt: "2026-06-06", amount: 57.45, financialAccountId: null, accountName: null } },
      { seq: 3, dueMonth: "2026-07", amount: 57.45 },
    ];
    expect(paidTotal(list)).toBe(114.9);
  });
});
