import type { DashboardState } from "@/lib/types";
import { budgetLinesForMonth, computedDebtMonthly, isDebtBudgetCategory } from "@/lib/finance/budget";
import { computedInsuranceMonthly } from "@/lib/finance/insurance";
import type { CpfBalances } from "@/lib/finance/cpf-interest";
import type { SpendingCategoryInput } from "./expenses";
import type { FirePlan } from "./plan";

/**
 * Gathers the planner's starting figures from the user's existing records and labels where each
 * one came from. Data hierarchy (as agreed for the prototype):
 *   1. actual records (balances, holdings, CPF, salary, recorded spending)
 *   2. configured budget lines when there is no recorded spending yet
 *   3. the user's own planner inputs (SRS, manual age, manual expenses)
 *   4. clearly-labelled sample figures, only when the user explicitly turns them on.
 * Nothing is invented: a figure with no source is reported as missing.
 */

export type FigureSource = "actual" | "budget" | "manual" | "assumption" | "sample" | "missing";

export type Sourced<T> = { value: T; source: FigureSource; note?: string };

/** The subset of `wealthSummary()` the planner needs. */
export type WealthInput = {
  port: number;
  fundsVal: number;
  ilpSpendable: number;
  ilpLocked: number;
  cash: number;
  liab: number;
  cpf: number;
};

export type SpendingInput = {
  /** Average monthly spending over the complete months with records. */
  monthlyAvg: number;
  monthlyIncomeAvg: number;
  savingsRate: number | null;
  activeMonths: number;
  /** Average monthly spending by category over the same months. */
  byCategory: SpendingCategoryInput[];
  periodLabel: string;
};

export type FireSnapshot = {
  isSample: boolean;
  age: Sourced<number | null>;
  cohortYear: number | null;
  monthlySalary: Sourced<number>;
  monthlyContribution: Sourced<number>;
  monthlySpending: Sourced<number>;
  savingsRate: Sourced<number | null>;
  spendingCategories: Sourced<SpendingCategoryInput[]>;
  accessible: {
    holdings: number;
    funds: number;
    ilpUnlocked: number;
    cash: number;
    emergencyReserve: number;
    cashAboveReserve: number;
    liabilities: number;
    /** Holdings + funds + unlocked ILP + cash above the reserve − liabilities. */
    total: number;
  };
  restricted: {
    cpfOa: number;
    cpfSa: number;
    cpfMa: number;
    srs: number;
    ilpLocked: number;
    total: number;
  };
  cpf: Sourced<CpfBalances>;
  /** Everything the user owns minus what they owe, including CPF and SRS (property not tracked). */
  netWorth: number;
  investable: number;
};

/** Sample figures for a first look — never mixed with real records, always labelled "Sample". */
export const FIRE_SAMPLE = {
  age: 32,
  monthlySalary: 7_500,
  monthlyContribution: 2_000,
  holdings: 85_000,
  funds: 20_000,
  cash: 40_000,
  cpf: { oa: 62_000, sa: 31_000, ma: 28_000 },
  categories: [
    { id: "sample:housing", label: "Housing & utilities", monthly: 950 },
    { id: "sample:food", label: "Food & groceries", monthly: 900 },
    { id: "sample:transport", label: "Transport", monthly: 250 },
    { id: "sample:medical", label: "Medical", monthly: 80 },
    { id: "sample:insurance", label: "Insurance premiums", monthly: 320 },
    { id: "sample:family", label: "Parents allowance", monthly: 600 },
    { id: "sample:travel", label: "Travel", monthly: 450 },
    { id: "sample:shopping", label: "Shopping & entertainment", monthly: 500 },
    { id: "sample:commute", label: "Work commute & lunches", monthly: 220 },
  ],
} as const;

/** Exact age in years (fractional) on `todayYmd`, or null for a missing/invalid date of birth. */
export function ageFromDob(dob: string | null | undefined, todayYmd: string): number | null {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [by, bm, bd] = dob.split("-").map(Number);
  const [ty, tm, td] = todayYmd.split("-").map(Number);
  if (![by, bm, bd, ty, tm, td].every(Number.isFinite)) return null;
  let months = (ty! - by!) * 12 + (tm! - bm!);
  if (td! < bd!) months -= 1;
  return months < 0 ? null : months / 12;
}

/** Budget lines as spending categories, for users who budget but have not logged spending yet. */
export function budgetCategories(S: DashboardState, ym: string): SpendingCategoryInput[] {
  const out: SpendingCategoryInput[] = budgetLinesForMonth(S, ym)
    .filter((b) => (b.type === "fixed" || b.type === "spend") && b.amt > 0 && !isDebtBudgetCategory(b.cat))
    .map((b) => ({ id: `budget:${b.id ?? b.cat}`, label: b.cat, monthly: b.amt }));
  const insurance = computedInsuranceMonthly(S);
  if (insurance > 0) out.push({ id: "budget:insurance", label: "Insurance premiums", monthly: insurance });
  const debt = computedDebtMonthly(S, ym);
  if (debt > 0) out.push({ id: "budget:loans", label: "Loan instalments", monthly: debt });
  return out;
}

export function buildFireSnapshot(args: {
  state: DashboardState;
  wealth: WealthInput;
  spending: SpendingInput | null;
  plan: FirePlan;
  todayYmd: string;
  /** Monthly investing from the Budget (investing lines + ILP premiums). */
  budgetMonthlyInvest: number;
}): FireSnapshot {
  const { state: S, wealth, spending, plan, todayYmd } = args;

  if (plan.useSampleData) return sampleSnapshot(plan);

  const dobAge = ageFromDob(S.dateOfBirth, todayYmd);
  const age: Sourced<number | null> =
    dobAge != null
      ? { value: dobAge, source: "actual", note: "From your date of birth in Me" }
      : plan.manualAge != null
        ? { value: plan.manualAge, source: "manual" }
        : { value: null, source: "missing", note: "Add your date of birth in Me, or enter your age here" };
  const cohortYear = dobAge != null && S.dateOfBirth ? Number(S.dateOfBirth.slice(0, 4)) + 55 : null;

  const hasSpending = spending != null && spending.activeMonths > 0 && spending.monthlyAvg > 0;
  const budgetCats = budgetCategories(S, todayYmd.slice(0, 7));
  const spendingCategories: Sourced<SpendingCategoryInput[]> = hasSpending
    ? { value: spending!.byCategory, source: "actual", note: `Average of ${spending!.periodLabel}` }
    : budgetCats.length > 0
      ? { value: budgetCats, source: "budget", note: "From your Budget — no recorded spending yet" }
      : { value: [], source: "missing" };
  const monthlySpendingValue = spendingCategories.value.reduce((s, c) => s + Math.max(0, c.monthly), 0);
  const monthlySpending: Sourced<number> = {
    value: hasSpending ? spending!.monthlyAvg : monthlySpendingValue,
    source: spendingCategories.source,
    note: spendingCategories.note,
  };

  const savingsRate: Sourced<number | null> =
    hasSpending && spending!.savingsRate != null
      ? { value: spending!.savingsRate, source: "actual", note: `Income kept over ${spending!.periodLabel}` }
      : { value: null, source: "missing", note: "Needs recorded income and spending" };

  const monthlyContribution: Sourced<number> =
    plan.monthlyContribution != null
      ? { value: plan.monthlyContribution, source: "manual" }
      : args.budgetMonthlyInvest > 0
        ? { value: args.budgetMonthlyInvest, source: "budget", note: "Investing lines in your Budget plus ILP premiums" }
        : { value: 0, source: "missing", note: "No investing set in your Budget" };

  const emergencyReserve = Math.max(0, monthlySpending.value * plan.emergencyMonths);
  const cash = Math.max(0, wealth.cash);
  const cashAboveReserve = Math.max(0, cash - emergencyReserve);
  const holdings = Math.max(0, wealth.port);
  const funds = Math.max(0, wealth.fundsVal);
  const ilpUnlocked = Math.max(0, wealth.ilpSpendable);
  const liabilities = Math.max(0, wealth.liab);
  const accessibleTotal = holdings + funds + ilpUnlocked + cashAboveReserve - liabilities;

  const cpf = { oa: Math.max(0, S.oa), sa: Math.max(0, S.sa), ma: Math.max(0, S.ma) };
  const cpfTotal = cpf.oa + cpf.sa + cpf.ma;
  const srs = Math.max(0, plan.srs.balance);
  const ilpLocked = Math.max(0, wealth.ilpLocked);

  return {
    isSample: false,
    age,
    cohortYear,
    monthlySalary: S.monthlySal > 0 ? { value: S.monthlySal, source: "actual", note: "Gross salary from Me" } : { value: 0, source: "missing" },
    monthlyContribution,
    monthlySpending,
    savingsRate,
    spendingCategories,
    accessible: {
      holdings,
      funds,
      ilpUnlocked,
      cash,
      emergencyReserve,
      cashAboveReserve,
      liabilities,
      total: accessibleTotal,
    },
    restricted: {
      cpfOa: cpf.oa,
      cpfSa: cpf.sa,
      cpfMa: cpf.ma,
      srs,
      ilpLocked,
      total: cpfTotal + srs + ilpLocked,
    },
    cpf: cpfTotal > 0 ? { value: cpf, source: "actual", note: "From CPF Outlook" } : { value: cpf, source: "missing" },
    netWorth: holdings + funds + ilpUnlocked + ilpLocked + cash - liabilities + cpfTotal + srs,
    investable: holdings + funds + ilpUnlocked + ilpLocked,
  };
}

function sampleSnapshot(plan: FirePlan): FireSnapshot {
  const s = FIRE_SAMPLE;
  const monthlySpending = s.categories.reduce((t, c) => t + c.monthly, 0);
  const reserve = monthlySpending * plan.emergencyMonths;
  const cashAbove = Math.max(0, s.cash - reserve);
  const cpfTotal = s.cpf.oa + s.cpf.sa + s.cpf.ma;
  const srs = Math.max(0, plan.srs.balance);
  const sample = (note?: string) => ({ source: "sample" as const, note: note ?? "Sample figure" });
  return {
    isSample: true,
    age: { value: s.age, ...sample() },
    cohortYear: null,
    monthlySalary: { value: s.monthlySalary, ...sample() },
    monthlyContribution:
      plan.monthlyContribution != null
        ? { value: plan.monthlyContribution, source: "manual" }
        : { value: s.monthlyContribution, ...sample() },
    monthlySpending: { value: monthlySpending, ...sample() },
    savingsRate: { value: 0.36, ...sample() },
    spendingCategories: { value: s.categories.map((c) => ({ ...c })), ...sample() },
    accessible: {
      holdings: s.holdings,
      funds: s.funds,
      ilpUnlocked: 0,
      cash: s.cash,
      emergencyReserve: reserve,
      cashAboveReserve: cashAbove,
      liabilities: 0,
      total: s.holdings + s.funds + cashAbove,
    },
    restricted: { cpfOa: s.cpf.oa, cpfSa: s.cpf.sa, cpfMa: s.cpf.ma, srs, ilpLocked: 0, total: cpfTotal + srs },
    cpf: { value: { ...s.cpf }, ...sample() },
    netWorth: s.holdings + s.funds + s.cash + cpfTotal + srs,
    investable: s.holdings + s.funds,
  };
}
