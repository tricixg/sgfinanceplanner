import { describe, expect, it } from "vitest";
import { classicFireAge, requiredCapitalAtRetirement, simulateFire, type FireSimInput } from "./simulate";

function input(over: Partial<FireSimInput> = {}): FireSimInput {
  return {
    ageNow: 40,
    retirementAge: 40,
    planningAge: 70,
    accessibleNow: 0,
    monthlyContribution: 0,
    contributionGrowth: 0,
    grossReturn: 0,
    fee: 0,
    inflation: 0,
    healthcareInflation: 0,
    expenses: { total: 0, healthcare: 0, general: 0 },
    srs: { balance: 0, annualContribution: 0, accessAge: 64, effectiveTaxRate: 0 },
    cpf: { withdrawalAt55: 0, withdrawalMonth: null, lifeStartAge: 65, lifeMonthly: 0 },
    ...over,
  };
}

const exp = (total: number, healthcare = 0) => ({ total, healthcare, general: total - healthcare });

describe("accumulation", () => {
  it("adds monthly contributions and compounds monthly to the annual rate", () => {
    const flat = simulateFire(input({ retirementAge: 41, planningAge: 41, monthlyContribution: 1_000 }));
    expect(flat.years[0]!.portfolio).toBeCloseTo(12_000, 6);
    expect(flat.years[0]!.contributions).toBeCloseTo(12_000, 6);

    const grow = simulateFire(input({ retirementAge: 50, planningAge: 50, accessibleNow: 100_000, grossReturn: 0.06 }));
    expect(grow.years[0]!.portfolio).toBeCloseTo(106_000, 4);
    expect(grow.years[9]!.portfolio).toBeCloseTo(100_000 * Math.pow(1.06, 10), 2);
  });

  it("separates contributions from growth, and reports fees and real values correctly", () => {
    const r = simulateFire(
      input({ retirementAge: 45, planningAge: 45, accessibleNow: 50_000, monthlyContribution: 500, grossReturn: 0.07, fee: 0.01, inflation: 0.03 })
    );
    const last = r.years[r.years.length - 1]!;
    expect(last.portfolio).toBeCloseTo(50_000 + last.contributions + last.growth, 6);
    expect(last.portfolioReal).toBeCloseTo(last.portfolio / Math.pow(1.03, 5), 6);
    const noFee = simulateFire(
      input({ retirementAge: 45, planningAge: 45, accessibleNow: 50_000, monthlyContribution: 500, grossReturn: 0.07, inflation: 0.03 })
    );
    expect(noFee.endPortfolio).toBeGreaterThan(r.endPortfolio);
  });

  it("raises contributions once a year", () => {
    const r = simulateFire(input({ retirementAge: 42, planningAge: 42, monthlyContribution: 1_000, contributionGrowth: 0.1 }));
    expect(r.years[1]!.contributions).toBeCloseTo(12_000 + 13_200, 6);
  });

  it("treats a negative starting balance as zero", () => {
    expect(simulateFire(input({ retirementAge: 41, planningAge: 41, accessibleNow: -5_000 })).endPortfolio).toBe(0);
  });
});

describe("drawdown", () => {
  it("lasts exactly when capital equals spending with no return or inflation", () => {
    const r = simulateFire(input({ accessibleNow: 30 * 40_000, expenses: exp(40_000) }));
    expect(r.depletedAtAge).toBeNull();
    expect(r.endPortfolio).toBeCloseTo(0, 4);
  });

  it("detects when and by how much the money runs out", () => {
    const r = simulateFire(input({ accessibleNow: 10 * 40_000, expenses: exp(40_000) }));
    expect(r.depletedAtAge).toBeCloseTo(50, 0);
    expect(r.shortfallReal).toBeCloseTo(20 * 40_000, 0);
  });

  it("CPF LIFE income reduces what the portfolio must pay (and is not double counted)", () => {
    const withLife = simulateFire(
      input({ accessibleNow: 0, ageNow: 65, retirementAge: 65, planningAge: 66, expenses: exp(24_000), cpf: { withdrawalAt55: 0, withdrawalMonth: null, lifeStartAge: 65, lifeMonthly: 1_500 } })
    );
    expect(withLife.years[0]!.fromCpfLife).toBeCloseTo(18_000, 6);
    expect(withLife.shortfallReal).toBeCloseTo(6_000, 6);
  });

  it("adds the CPF 55 withdrawal and SRS (net of tax on half) to the portfolio", () => {
    const r = simulateFire(
      input({
        ageNow: 54,
        retirementAge: 54,
        planningAge: 75,
        srs: { balance: 100_000, annualContribution: 0, accessAge: 64, effectiveTaxRate: 0.1 },
        cpf: { withdrawalAt55: 50_000, withdrawalMonth: 12, lifeStartAge: 70, lifeMonthly: 0 },
      })
    );
    const inflowCpf = r.years.reduce((s, y) => s + y.fromCpfWithdrawal, 0);
    expect(inflowCpf).toBe(50_000);
    // No spending, 0% return: every net SRS dollar is reinvested.
    expect(r.endPortfolio).toBeCloseTo(50_000 + 100_000 * (1 - 0.5 * 0.1), 4);
    expect(r.years.every((y) => y.fromSrs === 0)).toBe(true);
  });

  it("spends SRS first and splits each year's spending between sources without double counting", () => {
    const r = simulateFire(
      input({
        ageNow: 54,
        retirementAge: 54,
        planningAge: 80,
        accessibleNow: 600_000,
        expenses: exp(24_000),
        srs: { balance: 100_000, annualContribution: 0, accessAge: 64, effectiveTaxRate: 0.1 },
        cpf: { withdrawalAt55: 0, withdrawalMonth: null, lifeStartAge: 70, lifeMonthly: 1_000 },
      })
    );
    for (const y of r.years) {
      expect(y.fromPortfolio + y.fromSrs + y.fromCpfLife + y.unfunded).toBeCloseTo(y.expenses, 6);
    }
    // SRS starts at 64 and is spread over 10 years: $9,500 a year after tax, all spent.
    expect(r.years.find((y) => y.age === 64)!.fromSrs).toBe(0);
    expect(r.years.find((y) => y.age === 65)!.fromSrs).toBeCloseTo(9_500, 4);
  });

  it("applies a market shock in the first month of retirement", () => {
    const calm = simulateFire(input({ accessibleNow: 1_000_000, expenses: exp(10_000) }));
    const shock = simulateFire(input({ accessibleNow: 1_000_000, expenses: exp(10_000), shockAtRetirement: 0.25 }));
    expect(shock.portfolioAtRetirement).toBeCloseTo(750_000, 6);
    expect(calm.endPortfolio - shock.endPortfolio).toBeCloseTo(250_000, 4);
  });

  it("inflates spending in nominal terms and reports it in today's dollars", () => {
    const r = simulateFire(input({ accessibleNow: 5_000_000, expenses: exp(40_000, 4_000), inflation: 0.03, healthcareInflation: 0.06 }));
    expect(r.years[0]!.expensesReal).toBeLessThan(r.years[0]!.expenses);
    expect(r.years[10]!.expenses).toBeGreaterThan(40_000 * Math.pow(1.03, 10));
  });
});

describe("required capital", () => {
  it("bridge capital with no return or inflation = spending until CPF LIFE starts", () => {
    const i = input({ ageNow: 50, retirementAge: 55, planningAge: 90, expenses: exp(36_000) });
    expect(requiredCapitalAtRetirement(i, 65, 0).nominal).toBeCloseTo(360_000, -1);
  });

  it("total capital counts CPF LIFE income after it starts", () => {
    const i = input({
      ageNow: 55,
      retirementAge: 55,
      planningAge: 85,
      expenses: exp(36_000),
      cpf: { withdrawalAt55: 0, withdrawalMonth: null, lifeStartAge: 65, lifeMonthly: 1_000 },
    });
    // 10 years × 36k, then 20 years × (36k − 12k)
    expect(requiredCapitalAtRetirement(i, 85, 0).nominal).toBeCloseTo(360_000 + 480_000, -1);
  });

  it("is zero when CPF income alone covers spending, and when the window is empty", () => {
    const i = input({ ageNow: 65, retirementAge: 65, expenses: exp(12_000), cpf: { withdrawalAt55: 0, withdrawalMonth: null, lifeStartAge: 65, lifeMonthly: 2_000 } });
    expect(requiredCapitalAtRetirement(i, 70, 0).nominal).toBe(0);
    expect(requiredCapitalAtRetirement(input({ retirementAge: 65 }), 60, 0).nominal).toBe(0);
  });

  it("reports the real (today's dollars) value at the retirement date", () => {
    const i = input({ ageNow: 40, retirementAge: 50, planningAge: 90, expenses: exp(30_000), inflation: 0.02, grossReturn: 0.02 });
    const r = requiredCapitalAtRetirement(i, 60, 0);
    expect(r.real).toBeCloseTo(r.nominal / Math.pow(1.02, 10), 0);
    // Real return 0 → real bridge ≈ 10 years of today's spending.
    expect(r.real).toBeCloseTo(300_000, -3);
  });
});

describe("classic FIRE age", () => {
  it("is today when the portfolio already covers the FIRE number", () => {
    expect(classicFireAge(input({ accessibleNow: 1_000_000, expenses: exp(35_000) }), 0.035)).toBe(40);
  });

  it("is when savings first reach the FIRE number", () => {
    // 0 return, $50k/yr saved, $1M target → 20 years.
    expect(classicFireAge(input({ monthlyContribution: 50_000 / 12, expenses: exp(40_000) }), 0.04)).toBeCloseTo(60, 0);
  });

  it("counts the portfolio only — a large CPF withdrawal at 55 doesn't move it", () => {
    const base = input({ monthlyContribution: 50_000 / 12, expenses: exp(40_000) });
    const withCpf = { ...base, cpf: { ...base.cpf, withdrawalAt55: 900_000, withdrawalMonth: 15 * 12 } };
    expect(classicFireAge(withCpf, 0.04)).toBe(classicFireAge(base, 0.04));
  });

  it("is null without spending, a withdrawal rate, or progress", () => {
    expect(classicFireAge(input({ expenses: exp(0) }), 0.04)).toBeNull();
    expect(classicFireAge(input({ expenses: exp(40_000) }), 0)).toBeNull();
    expect(classicFireAge(input({ expenses: exp(40_000) }), 0.04)).toBeNull();
  });
});
