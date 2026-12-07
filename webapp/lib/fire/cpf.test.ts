import { describe, expect, it } from "vitest";
import { retirementSumsForCohort, CPF_RULES } from "./assumptions";
import { cpfLifeStartComparison, estimateCpfLifeMonthly, projectCpf } from "./cpf";

const base = {
  startYm: "2027-01",
  salaryGrowth: 0,
  retirementSumGrowth: 0.035,
  withdrawAt55: true,
};

describe("retirement sums", () => {
  it("uses published cohorts and projects later ones", () => {
    expect(retirementSumsForCohort(2026, 0.035)).toEqual({ brs: 110_200, frs: 220_400, ers: 440_800 });
    expect(retirementSumsForCohort(2027, 0.035)).toEqual({ brs: 114_100, frs: 228_200, ers: 456_400 });
    const later = retirementSumsForCohort(2037, 0.035);
    expect(later.frs).toBeCloseTo(228_200 * Math.pow(1.035, 10), -3);
    expect(later.ers).toBe(later.frs * 2);
    expect(later.brs).toBe(later.frs / 2);
    expect(retirementSumsForCohort(2037, 0).frs).toBe(228_200);
  });
});

describe("projectCpf", () => {
  it("contributes 37% of wages (capped at $8,000) for under-55s, split OA/SA/MA", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: 0, sa: 0, ma: 0 },
      ageNow: 30,
      cohortYear: 2052,
      monthlySalary: 10_000,
      retirementAge: 60,
      endAge: 31,
    });
    // One year of contributions on $8,000 (the ceiling).
    expect(p.rows[1]!.contributions).toBeCloseTo(8_000 * 0.37 * 12, 6);
    expect(p.rows[1]!.oa).toBeGreaterThan(p.rows[1]!.sa);
  });

  it("stops contributions at the retirement age — CPF only earns interest after FIRE", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: 50_000, sa: 30_000, ma: 20_000 },
      ageNow: 40,
      cohortYear: 2042,
      monthlySalary: 6_000,
      retirementAge: 40,
      endAge: 45,
    });
    expect(p.rows.every((r) => r.contributions === 0)).toBe(true);
    expect(p.rows[p.rows.length - 1]!.total).toBeGreaterThan(100_000); // interest only
  });

  it("forms the RA at 55 from SA then OA up to the FRS, and lets the rest of OA out", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: 200_000, sa: 150_000, ma: 30_000 },
      ageNow: 54.5,
      startYm: "2027-01",
      cohortYear: 2027,
      monthlySalary: 0,
      retirementAge: 50,
      endAge: 56,
    });
    expect(p.metFrs).toBe(true);
    expect(p.raAt55).toBeCloseTo(228_200, 0);
    expect(p.withdrawalAt55).toBeGreaterThan(100_000);
    expect(p.withdrawalMonth).toBe(6);
    const last = p.rows[p.rows.length - 1]!;
    expect(last.sa).toBe(0); // SA closes at 55
    expect(last.ra).toBeGreaterThanOrEqual(228_200);
  });

  it("allows only $5,000 out at 55 when the FRS is not met", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: 40_000, sa: 60_000, ma: 20_000 },
      ageNow: 54.9,
      cohortYear: 2027,
      monthlySalary: 0,
      retirementAge: 50,
      endAge: 56,
    });
    expect(p.metFrs).toBe(false);
    expect(p.withdrawalAt55).toBe(CPF_RULES.unconditionalWithdrawal);
    // OA went entirely into the RA, so the $5,000 comes out of RA savings.
    expect(p.raAt55).toBeLessThan(100_000);
  });

  it("withdraws nothing when the 55 withdrawal is switched off", () => {
    const p = projectCpf({
      ...base,
      withdrawAt55: false,
      balances: { oa: 200_000, sa: 250_000, ma: 30_000 },
      ageNow: 54.9,
      cohortYear: 2027,
      monthlySalary: 0,
      retirementAge: 50,
      endAge: 56,
    });
    expect(p.withdrawalAt55).toBe(0);
    expect(p.withdrawalMonth).toBeNull();
  });

  it("caps MediSave at the Basic Healthcare Sum and moves the excess to SA", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: 0, sa: 0, ma: 120_000 },
      ageNow: 40,
      startYm: "2026-06",
      cohortYear: 2041,
      monthlySalary: 0,
      retirementAge: 40,
      retirementSumGrowth: 0,
      endAge: 41,
    });
    expect(p.rows[1]!.ma).toBeLessThanOrEqual(79_000 + 2_000); // cap plus accrued, uncredited interest
    expect(p.rows[1]!.sa).toBeGreaterThan(40_000);
  });

  it("never produces negative balances from negative inputs", () => {
    const p = projectCpf({
      ...base,
      balances: { oa: -100, sa: -5, ma: -1 },
      ageNow: 30,
      cohortYear: 2052,
      monthlySalary: -1000,
      retirementAge: 50,
      endAge: 32,
    });
    for (const r of p.rows) expect(r.total).toBeGreaterThanOrEqual(0);
  });
});

describe("CPF LIFE estimate", () => {
  it("matches CPF Board's 2026-cohort illustrations at BRS / FRS / ERS", () => {
    expect(estimateCpfLifeMonthly(110_200, 220_400, 65)).toBeCloseTo(950, 6);
    expect(estimateCpfLifeMonthly(220_400, 220_400, 65)).toBeCloseTo(1_780, 6);
    expect(estimateCpfLifeMonthly(440_800, 220_400, 65)).toBeCloseTo(3_440, 6);
  });

  it("caps at the ERS, scales with the cohort's FRS and is 0 without an RA", () => {
    expect(estimateCpfLifeMonthly(900_000, 220_400, 65)).toBeCloseTo(3_440, 6);
    expect(estimateCpfLifeMonthly(440_800, 440_800, 65)).toBeCloseTo(1_780 * 2, 6);
    expect(estimateCpfLifeMonthly(0, 220_400, 65)).toBe(0);
    expect(estimateCpfLifeMonthly(-5, 220_400, 65)).toBe(0);
  });

  it("adds up to 7% a year for deferring, clamped to ages 65–70", () => {
    const at65 = estimateCpfLifeMonthly(220_400, 220_400, 65);
    expect(estimateCpfLifeMonthly(220_400, 220_400, 70)).toBeCloseTo(at65 * Math.pow(1.07, 5), 6);
    expect(estimateCpfLifeMonthly(220_400, 220_400, 75)).toBeCloseTo(at65 * Math.pow(1.07, 5), 6);
    expect(estimateCpfLifeMonthly(220_400, 220_400, 60)).toBeCloseTo(at65, 6);
  });

  it("compares start ages 65–70 with real values at the start", () => {
    const rows = cpfLifeStartComparison(220_400, 220_400, 55, 0.02, 90);
    expect(rows.map((r) => r.startAge)).toEqual([65, 66, 67, 68, 69, 70]);
    expect(rows[0]!.monthlyRealAtStart).toBeCloseTo(1_780 / Math.pow(1.02, 10), 6);
    expect(rows[5]!.totalToPlanningAge).toBeCloseTo(rows[5]!.monthlyNominal * 12 * 20, 6);
  });
});

describe("OA used for housing", () => {
  it("leaves OA each month until the loan ends, shrinking the 55 withdrawal", () => {
    const common = {
      ...base,
      balances: { oa: 100_000, sa: 60_000, ma: 30_000 },
      ageNow: 40,
      startYm: "2026-01",
      cohortYear: 2041,
      monthlySalary: 8_000,
      retirementAge: 50,
      endAge: 56,
    };
    const none = projectCpf(common);
    const mortgage = projectCpf({ ...common, housingMonthly: 1_200, housingUntilAge: 50 });
    expect(mortgage.withdrawalAt55).toBeLessThan(none.withdrawalAt55 - 100_000);
    expect(mortgage.rows.every((r) => r.oa >= 0)).toBe(true);
  });
});
