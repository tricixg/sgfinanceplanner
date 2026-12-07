import type { CpfBalances } from "@/lib/finance/cpf-interest";
import { CPF_RULES } from "./assumptions";
import { cpfLifeStartComparison, estimateCpfLifeMonthly, projectCpf, type CpfLifeStartOption, type CpfProjection } from "./cpf";
import { expensesByTier, realExpensesAt, scaleTiers, type AnnualExpenses, type FireExpenseLine } from "./expenses";
import {
  baristaFireNumber,
  coastFireNumber,
  fireNumber,
  netReturn,
  progressRatio,
  realReturn,
  withdrawalRateTable,
} from "./math";
import { CPF_HOUSING_ACCRUED_RATE, type FireHousing } from "./housing";
import type { BudgetTier, FirePlan } from "./plan";
import {
  classicFireAge,
  requiredCapitalAtRetirement,
  simulateFire,
  type FireSimHousing,
  type FireSimInput,
  type FireSimResult,
} from "./simulate";

/**
 * Composes the FIRE calculations into one result for the dashboard. Pure: the UI passes in the
 * user's figures (already gathered from their records by `buildFireSnapshot`) and the plan, and
 * renders what comes back. Called inside one `useMemo`, so it runs only when an input changes.
 */

export type FireEngineInput = {
  plan: FirePlan;
  /** Fractional current age; null when neither a date of birth nor a manual age is known. */
  ageNow: number | null;
  /** Year the user turns 55 (from date of birth); estimated from age when null. */
  cohortYear: number | null;
  todayYmd: string;
  accessibleNow: number;
  monthlyContribution: number;
  monthlySalary: number;
  cpf: CpfBalances;
  expenseLines: FireExpenseLine[];
  /** The BTO plan as FIRE schedules (lib/fire/housing.ts); null/absent = no flat modelled. */
  housing?: FireHousing | null;
};

export type FireEngineOptions = {
  /** Skip the conservative/optimistic scenarios and the required-capital search (what-if comparisons). */
  lite?: boolean;
};

export type FireWealthPoint = {
  age: number;
  /** All in today's dollars. CPF is null after the CPF projection ends (CPF LIFE pays out instead). */
  portfolio: number;
  cpf: number | null;
  /** Your share of the flat's value less your share of the outstanding loan (or paid so far, before keys). */
  propertyEquity: number;
  propertyValue: number;
  loan: number;
  netWorth: number;
};

export type FireHousingResult = {
  wealth: FireWealthPoint[];
  /** CPF used for the flat and accrued interest, by CPF projection row (nominal). */
  cpfHousing: { age: number; principal: number; accrued: number }[];
  /** The same, month by month from now, to the end of the CPF projection (nominal). */
  cpfHousingMonthly: { principal: number[]; accrued: number[] };
  /** On the optional sale: refunded to CPF, and released to the portfolio (nominal). */
  sale: { age: number; refund: number; released: number; grossEquity: number } | null;
  /** Your share of property equity today (nominal). */
  equityNow: number;
  loanNow: number;
};

export type FireNumbers = {
  lean: number | null;
  regular: number | null;
  fat: number | null;
  coast: number | null;
  barista: number | null;
  /** The target tier's number — the headline FIRE number. */
  target: number | null;
};

export type ScenarioKey = "conservative" | "base" | "optimistic";

export type ScenarioResult = {
  key: ScenarioKey;
  label: string;
  grossReturn: number;
  inflation: number;
  fireNumber: number | null;
  classicAge: number | null;
  cpfAwareAge: number | null;
  sim: FireSimResult;
  requiredReal: number;
};

export type Milestone = {
  key: string;
  label: string;
  age: number | null;
  detail: string;
  reached: boolean;
};

export type FireResult = {
  ready: boolean;
  missing: ("age" | "expenses")[];
  ageNow: number;
  cohortYear: number;
  yearsToRetirement: number;
  expenses: ReturnType<typeof expensesByTier>;
  /** Target-tier spending in today's dollars (healthcare drift from now to retirement applied). */
  annualExpensesAtRetirement: number;
  numbers: FireNumbers;
  withdrawalTable: ReturnType<typeof withdrawalRateTable>;
  progress: number | null;
  coastReached: boolean;
  classicFireAge: number | null;
  cpfAwareFireAge: number | null;
  realNetReturn: number;
  sim: FireSimResult;
  simInput: FireSimInput;
  cpf: CpfProjection;
  cpfLifeMonthly: number;
  cpfLifeOptions: CpfLifeStartOption[];
  bridge: {
    retirementAge: number;
    lifeStartAge: number;
    bridgeYears: number;
    /** Capital at retirement needed to reach CPF LIFE (today's dollars). */
    bridgeCapitalReal: number;
    /** Capital at retirement needed to last to the planning age with CPF LIFE (today's dollars). */
    totalCapitalReal: number;
    projectedReal: number;
    surplusReal: number;
    portfolioAtCpfLifeReal: number | null;
    depletedAtAge: number | null;
  };
  milestones: Milestone[];
  scenarios: ScenarioResult[];
  housing: FireHousingResult | null;
};

const TIER_FOR: Record<"lean" | "regular" | "fat", BudgetTier> = {
  lean: "basic",
  regular: "comfortable",
  fat: "premium",
};

type Core = {
  simInput: FireSimInput;
  cpf: CpfProjection;
  lifeMonthly: number;
  saleReleased: number;
};

/**
 * Joins the flat's schedules to the CPF projection: OA the flat needs but OA doesn't have (or after
 * the projection ends) becomes cash, and on a sale the CPF refund comes off the proceeds first.
 */
function housingForSim(h: FireHousing, cpf: CpfProjection): { sim: FireSimHousing; released: number } {
  const oneOff = h.schedule.oneOff.slice();
  for (let m = 0; m < oneOff.length; m++) {
    const draw = h.schedule.oaDraws[m] ?? 0;
    if (draw <= 0) continue;
    oneOff[m]! -= m < cpf.months ? (cpf.housingShortfall[m] ?? 0) : draw;
  }
  let released = 0;
  if (h.sale) {
    released = Math.max(0, h.sale.grossEquity - cpf.saleRefund) * h.sale.releaseShare;
    oneOff[h.sale.month]! += released;
  }
  return { sim: { oneOff, recurring: h.schedule.recurring, investOverride: h.schedule.investOverride }, released };
}

function cohortFor(input: FireEngineInput, ageNow: number): number {
  if (input.cohortYear != null) return input.cohortYear;
  const year = Number(input.todayYmd.slice(0, 4));
  return year + Math.round(CPF_RULES.raFormationAge - ageNow);
}

function buildCore(
  input: FireEngineInput,
  ageNow: number,
  expenses: AnnualExpenses,
  overrides: { retirementAge?: number; grossReturn?: number; inflation?: number; healthcareInflation?: number }
): Core {
  const p = input.plan;
  const retirementAge = overrides.retirementAge ?? p.retirementAge;
  const cpf = projectCpf({
    balances: input.cpf,
    ageNow,
    startYm: input.todayYmd.slice(0, 7),
    cohortYear: cohortFor(input, ageNow),
    monthlySalary: input.monthlySalary,
    salaryGrowth: p.salaryGrowth,
    retirementAge,
    retirementSumGrowth: p.cpf.retirementSumGrowth,
    withdrawAt55: p.cpf.withdrawAt55,
    // A flat from the BTO planner replaces the manual OA housing figure.
    housingMonthly: input.housing ? 0 : p.cpf.housingMonthly,
    housingUntilAge: p.cpf.housingUntilAge,
    endAge: Math.max(CPF_RULES.latestPayoutStartAge, Math.ceil(ageNow) + 1),
    housing: input.housing
      ? {
          oaDraws: input.housing.schedule.oaDraws,
          grantCredits: input.housing.schedule.grantCredits,
          usedBefore: input.housing.usedBefore,
          saleMonth: input.housing.sale?.month ?? null,
          saleProceeds: input.housing.sale?.grossEquity,
          accruedRate: CPF_HOUSING_ACCRUED_RATE,
        }
      : undefined,
  });
  const housing = input.housing ? housingForSim(input.housing, cpf) : null;
  const lifeMonthly = estimateCpfLifeMonthly(cpf.raForLife, cpf.sums.frs, p.cpf.lifeStartAge);
  const simInput: FireSimInput = {
    ageNow,
    retirementAge: Math.max(ageNow, retirementAge),
    planningAge: Math.max(p.planningAge, Math.ceil(ageNow) + 1),
    accessibleNow: input.accessibleNow,
    monthlyContribution: input.monthlyContribution,
    contributionGrowth: p.contributionGrowth,
    grossReturn: overrides.grossReturn ?? p.expectedReturn,
    fee: p.investmentFee,
    inflation: overrides.inflation ?? p.inflation,
    healthcareInflation: overrides.healthcareInflation ?? p.healthcareInflation,
    expenses,
    srs: p.srs,
    cpf: {
      withdrawalAt55: cpf.withdrawalAt55,
      withdrawalMonth: cpf.withdrawalMonth,
      lifeStartAge: p.cpf.lifeStartAge,
      lifeMonthly,
    },
    housing: housing?.sim,
  };
  return { simInput, cpf, lifeMonthly, saleReleased: housing?.released ?? 0 };
}

/**
 * Earliest whole age (from today) at which the plan lasts to the planning age, counting CPF and SRS.
 * Retiring later only adds contributions and shortens retirement, so the answer is found by binary
 * search over ages rather than trying each one.
 */
function cpfAwareFireAge(
  input: FireEngineInput,
  ageNow: number,
  expenses: AnnualExpenses,
  overrides: { grossReturn?: number; inflation?: number; healthcareInflation?: number }
): number | null {
  if (!(expenses.total > 0)) return null;
  const lasts = (age: number) =>
    simulateFire(buildCore(input, ageNow, expenses, { ...overrides, retirementAge: age }).simInput)
      .depletedAtAge == null;
  let lo = Math.ceil(ageNow);
  let hi = Math.min(75, input.plan.planningAge - 1);
  if (lo > hi || !lasts(hi)) return null;
  if (lasts(lo)) return lo;
  // Invariant: lo fails, hi works.
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (lasts(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

export function runFireEngine(input: FireEngineInput, opts: FireEngineOptions = {}): FireResult {
  const p = input.plan;
  const missing: FireResult["missing"] = [];
  if (input.ageNow == null) missing.push("age");
  const ageNow = input.ageNow ?? 35;
  const expenses = scaleTiers(expensesByTier(input.expenseLines, p), p.expenseScale);
  if (expenses.source === "none") missing.push("expenses");

  const target = expenses[p.targetTier];
  const yearsToRetirement = Math.max(0, p.retirementAge - ageNow);
  const atRetirement = (e: AnnualExpenses) =>
    realExpensesAt(e, yearsToRetirement, p.inflation, p.healthcareInflation);
  const annualExpensesAtRetirement = atRetirement(target);

  const real = realReturn(netReturn(p.expectedReturn, p.investmentFee), p.inflation);
  const regular = fireNumber(atRetirement(expenses.comfortable), p.withdrawalRate);
  const numbers: FireNumbers = {
    lean: fireNumber(atRetirement(expenses.basic), p.withdrawalRate),
    regular,
    fat: fireNumber(atRetirement(expenses.premium), p.withdrawalRate),
    coast: regular == null ? null : coastFireNumber(regular, real, yearsToRetirement),
    barista: baristaFireNumber(atRetirement(expenses.comfortable), p.baristaMonthlyIncome * 12, p.withdrawalRate),
    target: fireNumber(annualExpensesAtRetirement, p.withdrawalRate),
  };
  const accessible = Math.max(0, input.accessibleNow);

  const core = buildCore(input, ageNow, target, {});
  const sim = simulateFire(core.simInput);
  const classic = classicFireAge(core.simInput, p.withdrawalRate);
  const cpfAware = cpfAwareFireAge(input, ageNow, target, {});

  const retirementAge = core.simInput.retirementAge;
  const lifeStartAge = p.cpf.lifeStartAge;
  const skip = { nominal: 0, real: 0 };
  const bridgeCap = opts.lite ? skip : requiredCapitalAtRetirement(core.simInput, lifeStartAge, sim.srsAtRetirement);
  const totalCap = opts.lite
    ? skip
    : requiredCapitalAtRetirement(core.simInput, core.simInput.planningAge, sim.srsAtRetirement);

  const tierAge = (tier: BudgetTier) =>
    classicFireAge({ ...core.simInput, expenses: expenses[tier] }, p.withdrawalRate);
  const leanAge = tierAge(TIER_FOR.lean);
  const regularAge = tierAge(TIER_FOR.regular);
  const fatAge = tierAge(TIER_FOR.fat);
  const coastReached = numbers.coast != null && numbers.coast > 0 && accessible >= numbers.coast;
  const coastAge = coastReached ? ageNow : coastFireAgeFromSim(sim, numbers.regular, real, p.retirementAge);

  const milestones: Milestone[] = [
    {
      key: "coast",
      label: "Coast FIRE",
      age: coastAge,
      detail: "Enough invested to stop contributing and still reach Regular FIRE by your retirement age.",
      reached: coastReached,
    },
    { key: "lean", label: "Lean FIRE", age: leanAge, detail: "Basic budget covered by the portfolio.", reached: leanAge != null && leanAge <= ageNow },
    { key: "regular", label: "Regular FIRE", age: regularAge, detail: "Comfortable budget covered by the portfolio.", reached: regularAge != null && regularAge <= ageNow },
    { key: "fat", label: "Fat FIRE", age: fatAge, detail: "Premium budget covered by the portfolio.", reached: fatAge != null && fatAge <= ageNow },
    {
      key: "cpf55",
      label: "CPF at 55",
      age: CPF_RULES.raFormationAge,
      detail: core.cpf.metFrs
        ? "Retirement Account formed at the Full Retirement Sum; the rest of OA can be withdrawn."
        : "Retirement Account formed; up to $5,000 can be withdrawn.",
      reached: ageNow >= CPF_RULES.raFormationAge,
    },
    {
      key: "srs",
      label: "SRS penalty-free",
      age: p.srs.accessAge,
      detail: "SRS withdrawals are 50% taxable and penalty-free from the statutory retirement age.",
      reached: ageNow >= p.srs.accessAge,
    },
    {
      key: "cpflife",
      label: "CPF LIFE payouts",
      age: lifeStartAge,
      detail: "Monthly payouts for life from your chosen start age (65–70).",
      reached: ageNow >= lifeStartAge,
    },
  ];

  const scenarioKeys = opts.lite ? (["base"] as const) : (["conservative", "base", "optimistic"] as const);
  const scenarios = scenarioKeys.map((key): ScenarioResult => {
    const d = key === "base" ? { returnDelta: 0, inflationDelta: 0 } : p.scenarios[key];
    const grossReturn = p.expectedReturn + d.returnDelta;
    const inflation = p.inflation + d.inflationDelta;
    const healthcareInflation = p.healthcareInflation + d.inflationDelta;
    const ov = { grossReturn, inflation, healthcareInflation };
    const c = key === "base" ? core : buildCore(input, ageNow, target, ov);
    const s = key === "base" ? sim : simulateFire(c.simInput);
    const req =
      key === "base"
        ? totalCap
        : requiredCapitalAtRetirement(c.simInput, c.simInput.planningAge, s.srsAtRetirement);
    return {
      key,
      label: key === "base" ? "Base" : key === "conservative" ? "Conservative" : "Optimistic",
      grossReturn,
      inflation,
      fireNumber: fireNumber(
        realExpensesAt(target, yearsToRetirement, inflation, healthcareInflation),
        p.withdrawalRate
      ),
      classicAge: key === "base" ? classic : classicFireAge(c.simInput, p.withdrawalRate),
      cpfAwareAge: key === "base" ? cpfAware : cpfAwareFireAge(input, ageNow, target, ov),
      sim: s,
      requiredReal: req.real,
    };
  });

  return {
    ready: missing.length === 0,
    missing,
    ageNow,
    cohortYear: cohortFor(input, ageNow),
    yearsToRetirement,
    expenses,
    annualExpensesAtRetirement,
    numbers,
    withdrawalTable: withdrawalRateTable(annualExpensesAtRetirement, p.customWithdrawalRate),
    progress: progressRatio(accessible, numbers.target),
    coastReached,
    classicFireAge: classic,
    cpfAwareFireAge: cpfAware,
    realNetReturn: real,
    sim,
    simInput: core.simInput,
    cpf: core.cpf,
    cpfLifeMonthly: core.lifeMonthly,
    cpfLifeOptions: cpfLifeStartComparison(core.cpf.raForLife, core.cpf.sums.frs, ageNow, p.inflation, p.planningAge),
    bridge: {
      retirementAge,
      lifeStartAge,
      bridgeYears: Math.max(0, lifeStartAge - retirementAge),
      bridgeCapitalReal: bridgeCap.real,
      totalCapitalReal: totalCap.real,
      projectedReal: sim.portfolioAtRetirementReal,
      surplusReal: sim.portfolioAtRetirementReal - totalCap.real,
      portfolioAtCpfLifeReal: sim.portfolioAtCpfLifeReal,
      depletedAtAge: sim.depletedAtAge,
    },
    milestones,
    scenarios,
    housing: input.housing ? housingResult(input.housing, core, sim, ageNow, p.inflation) : null,
  };
}

/** Property, loan, CPF and portfolio side by side, year by year, for net worth. */
function housingResult(
  h: FireHousing,
  core: Core,
  sim: FireSimResult,
  ageNow: number,
  inflation: number
): FireHousingResult {
  const { value, loan, paidTowards } = h.schedule;
  const last = value.length - 1;
  const keysAt = h.keysCollected ? -1 : h.months.keys;
  const sale = h.sale;
  const retained = sale ? Math.max(0, sale.grossEquity - core.cpf.saleRefund) - core.saleReleased : 0;
  const at = (m: number) => {
    const i = Math.min(last, Math.max(0, m));
    if (sale && i >= sale.month) {
      // After a sale: whatever wasn't released is in the next home, bought outright.
      const growth = (value[sale.month] ?? 0) > 0 ? (value[i] ?? 0) / value[sale.month]! : 1;
      const v = retained * growth;
      return { value: v, loan: 0, equity: v };
    }
    if (i >= keysAt && (value[i] ?? 0) > 0) {
      return { value: value[i]!, loan: loan[i]!, equity: value[i]! - loan[i]! };
    }
    return { value: paidTowards[i] ?? 0, loan: 0, equity: paidTowards[i] ?? 0 };
  };
  const rows = core.cpf.rows;
  const point = (k: number, age: number, portfolioReal: number): FireWealthPoint => {
    const idx = Math.pow(1 + inflation, k);
    const prop = at(Math.round(k * 12));
    const cpfRow = rows[k];
    const cpf = cpfRow ? cpfRow.total / idx : null;
    const equity = prop.equity / idx;
    return {
      age,
      portfolio: portfolioReal,
      cpf,
      propertyEquity: equity,
      propertyValue: prop.value / idx,
      loan: prop.loan / idx,
      netWorth: portfolioReal + (cpf ?? 0) + equity,
    };
  };
  const wealth = [point(0, ageNow, Math.max(0, core.simInput.accessibleNow))];
  sim.years.forEach((y, i) => wealth.push(point(i + 1, y.age, y.portfolioReal)));
  const now = at(0);
  return {
    wealth,
    cpfHousing: rows.map((r) => ({ age: r.age, principal: r.housingPrincipal, accrued: r.housingAccrued })),
    cpfHousingMonthly: core.cpf.housingLedger,
    sale: sale
      ? {
          age: Math.round((ageNow + sale.month / 12) * 10) / 10,
          refund: core.cpf.saleRefund,
          released: core.saleReleased,
          grossEquity: sale.grossEquity,
        }
      : null,
    equityNow: now.equity,
    loanNow: now.loan,
  };
}

/**
 * First simulated year-end at which the portfolio (today's dollars) could coast to the Regular FIRE
 * number by the retirement age with no more contributions.
 */
function coastFireAgeFromSim(
  sim: FireSimResult,
  regular: number | null,
  realNet: number,
  retirementAge: number
): number | null {
  if (regular == null || !(regular > 0)) return null;
  for (const y of sim.years) {
    if (y.phase !== "accumulate") break;
    const need = coastFireNumber(regular, realNet, retirementAge - y.age);
    if (y.portfolioReal >= need) return y.age;
  }
  return null;
}
