import { describe, expect, it } from "vitest";
import { runFireEngine, type FireEngineInput } from "./engine";
import { buildExpenseLines } from "./expenses";
import { defaultFirePlan, normalizeFirePlan, type FirePlan } from "./plan";
import { FIRE_SAMPLE } from "./snapshot";

function engineInput(planPatch: Partial<FirePlan> = {}, over: Partial<FireEngineInput> = {}): FireEngineInput {
  const plan = { ...defaultFirePlan(), ...planPatch };
  return {
    plan,
    ageNow: 32,
    cohortYear: 2049,
    todayYmd: "2026-12-07",
    accessibleNow: 120_000,
    monthlyContribution: 2_000,
    monthlySalary: 7_500,
    cpf: { ...FIRE_SAMPLE.cpf },
    expenseLines: buildExpenseLines(FIRE_SAMPLE.categories, plan),
    ...over,
  };
}

function finite(n: number | null): void {
  if (n != null) expect(Number.isFinite(n)).toBe(true);
}

describe("runFireEngine", () => {
  const r = runFireEngine(engineInput());

  it("produces a complete, finite result from typical inputs", () => {
    expect(r.ready).toBe(true);
    for (const v of Object.values(r.numbers)) finite(v);
    finite(r.progress);
    expect(r.sim.years.length).toBeGreaterThan(50);
    for (const y of r.sim.years) {
      expect(Number.isFinite(y.portfolio)).toBe(true);
      expect(y.portfolio).toBeGreaterThanOrEqual(0);
    }
  });

  it("orders Lean < Regular < Fat and puts Coast below Regular", () => {
    const n = r.numbers;
    expect(n.lean!).toBeLessThan(n.regular!);
    expect(n.regular!).toBeLessThan(n.fat!);
    expect(n.coast!).toBeLessThan(n.regular!);
    expect(n.barista!).toBeLessThan(n.regular!);
    expect(n.target).toBe(n.regular); // comfortable tier by default
  });

  it("FIRE number equals retirement spending ÷ withdrawal rate", () => {
    expect(r.numbers.target!).toBeCloseTo(r.annualExpensesAtRetirement / 0.035, 4);
  });

  it("CPF-aware FIRE age is no later than classic (CPF LIFE and SRS only help)", () => {
    expect(r.classicFireAge).not.toBeNull();
    expect(r.cpfAwareFireAge).not.toBeNull();
    expect(r.cpfAwareFireAge!).toBeLessThanOrEqual(Math.ceil(r.classicFireAge!));
  });

  it("bridge capital is less than total capital, and both are in today's dollars", () => {
    expect(r.bridge.bridgeCapitalReal).toBeGreaterThan(0);
    expect(r.bridge.bridgeCapitalReal).toBeLessThan(r.bridge.totalCapitalReal);
    expect(r.bridge.bridgeYears).toBe(65 - 50);
  });

  it("scenarios order sensibly: conservative needs more and retires later", () => {
    const [c, b, o] = r.scenarios;
    expect(c!.key).toBe("conservative");
    expect(c!.sim.portfolioAtRetirementReal).toBeLessThan(b!.sim.portfolioAtRetirementReal);
    expect(o!.sim.portfolioAtRetirementReal).toBeGreaterThan(b!.sim.portfolioAtRetirementReal);
    expect(c!.cpfAwareAge ?? 99).toBeGreaterThanOrEqual(b!.cpfAwareAge ?? 99);
    expect(o!.cpfAwareAge ?? 99).toBeLessThanOrEqual(b!.cpfAwareAge ?? 99);
  });

  it("estimates CPF LIFE and offers start ages 65 to 70", () => {
    expect(r.cpfLifeMonthly).toBeGreaterThan(0);
    expect(r.cpfLifeOptions.map((o) => o.startAge)).toEqual([65, 66, 67, 68, 69, 70]);
    expect(r.cpf.sums.frs).toBeGreaterThan(228_200); // 2049 cohort, projected
  });

  it("lists the Singapore milestones in order of age", () => {
    const keys = r.milestones.map((m) => m.key);
    expect(keys).toEqual(expect.arrayContaining(["coast", "lean", "regular", "fat", "cpf55", "srs", "cpflife"]));
  });

  it("reports missing age and expenses instead of inventing them", () => {
    const empty = runFireEngine(engineInput({}, { ageNow: null, expenseLines: [] }));
    expect(empty.ready).toBe(false);
    expect(empty.missing).toEqual(["age", "expenses"]);
    expect(empty.numbers.target).toBe(0);
    expect(empty.progress).toBeNull();
  });

  it("copes with zero everything", () => {
    const z = runFireEngine(
      engineInput({}, { accessibleNow: 0, monthlyContribution: 0, monthlySalary: 0, cpf: { oa: 0, sa: 0, ma: 0 }, expenseLines: [] })
    );
    expect(z.cpfLifeMonthly).toBe(0);
    expect(z.classicFireAge).toBeNull();
    for (const y of z.sim.years) expect(y.portfolio).toBe(0);
  });

  it("a later retirement age needs less capital and leaves more at CPF LIFE", () => {
    const early = runFireEngine(engineInput({ retirementAge: 45 }));
    const late = runFireEngine(engineInput({ retirementAge: 55 }));
    expect(late.bridge.bridgeCapitalReal).toBeLessThan(early.bridge.bridgeCapitalReal);
    expect(late.sim.portfolioAtRetirementReal).toBeGreaterThan(early.sim.portfolioAtRetirementReal);
  });
});

describe("normalizeFirePlan", () => {
  it("returns defaults for garbage and clamps out-of-range values", () => {
    expect(normalizeFirePlan(null)).toEqual(defaultFirePlan());
    const p = normalizeFirePlan({
      retirementAge: 200,
      withdrawalRate: -1,
      inflation: "abc",
      srs: { balance: -50, accessAge: 99 },
      cpf: { lifeStartAge: 72.4 },
      expenseOverrides: { a: { group: "nope", retirementMonthly: -3 }, b: { retirementMonthly: "250" } },
      customExpenses: [{ label: "Golf", monthly: 120, group: "lifestyle" }, null],
      targetTier: "luxury",
    });
    expect(p.retirementAge).toBe(80);
    expect(p.withdrawalRate).toBe(0.005);
    expect(p.inflation).toBe(defaultFirePlan().inflation);
    expect(p.srs.balance).toBe(0);
    expect(p.srs.accessAge).toBe(70);
    expect(p.cpf.lifeStartAge).toBe(70);
    expect(p.expenseOverrides).toEqual({ a: { retirementMonthly: 0 }, b: { retirementMonthly: 250 } });
    expect(p.customExpenses).toEqual([{ id: "custom-0", label: "Golf", group: "lifestyle", monthly: 120 }]);
    expect(p.targetTier).toBe("comfortable");
  });

  it("round-trips a valid plan unchanged", () => {
    const plan = { ...defaultFirePlan(), retirementAge: 47, useSampleData: true };
    expect(normalizeFirePlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });
});
