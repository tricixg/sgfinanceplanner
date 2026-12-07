import { CPF_RULES, FIRE_DEFAULTS, SG_AGES } from "./assumptions";

/**
 * The FIRE planner's saved inputs. Stored in `dashboard_state.data.prefs.firePlanner` (an existing
 * JSONB column), so no migration is needed. Only assumptions and things the app does not track
 * elsewhere (SRS, retirement expense edits) live here — balances, salary, CPF and spending are read
 * from their existing records every time.
 */

export const FIRE_EXPENSE_GROUPS = [
  "housing",
  "food",
  "transport",
  "healthcare",
  "insurance",
  "family",
  "travel",
  "lifestyle",
  "other",
] as const;

export type FireExpenseGroup = (typeof FIRE_EXPENSE_GROUPS)[number];

export const FIRE_GROUP_LABEL: Record<FireExpenseGroup, string> = {
  housing: "Housing & utilities",
  food: "Food",
  transport: "Transport",
  healthcare: "Healthcare",
  insurance: "Insurance",
  family: "Family",
  travel: "Travel",
  lifestyle: "Lifestyle",
  other: "Other",
};

/** Essentials are kept in full even on a basic budget; discretionary spend is what flexes. */
export const ESSENTIAL_GROUPS: ReadonlySet<FireExpenseGroup> = new Set([
  "housing",
  "food",
  "transport",
  "healthcare",
  "insurance",
  "family",
]);

export type BudgetTier = "basic" | "comfortable" | "premium";

export type TierMultipliers = { essential: number; discretionary: number };

export type FireExpenseOverride = {
  group?: FireExpenseGroup;
  /** Monthly amount in retirement, today's dollars. Absent = same as today. */
  retirementMonthly?: number;
  /** Spending that stops when you stop working (commute, loan instalments, investing lines). */
  endsAtRetirement?: boolean;
};

export type FireCustomExpense = {
  id: string;
  label: string;
  group: FireExpenseGroup;
  monthly: number;
};

export type FireScenarioDelta = { returnDelta: number; inflationDelta: number };

/**
 * How the BTO plan enters the FIRE projection. The flat itself (price, loan, grants, dates, CPF/cash
 * split) is never stored here — it is read live from the BTO planner. These are only the things the
 * BTO planner doesn't model, which matter for FIRE.
 */
export type FireHousingSettings = {
  /** Use the BTO planner's plan in the projection (when a plan with a price exists). */
  includeBto: boolean;
  /** Your share of the flat: its cash payments, mortgage and equity. null = your share of household income. */
  share: number | null;
  /**
   * Of the mortgage your CPF OA inflow could cover, the part actually paid from OA (1 = the BTO
   * planner's CPF-first rule; 0 = pay it all in cash and leave OA to grow).
   */
  mortgageFromOa: number;
  /** Renovation and furnishing for the whole household, today's dollars, paid at key collection. */
  renovation: number;
  /** Rent (your share) that stops when you collect the keys, a month in today's dollars. */
  rentSaved: number;
  /** New monthly home costs from key collection (your share): S&CC, property tax, utilities. */
  homeCosts: number;
  /** Monthly investing after key collection, if you plan a different figure. null = before-keys investing less housing costs. */
  investAfterKeys: number | null;
  /** Yearly change in the flat's value (nominal). 0 = no appreciation assumed. */
  appreciation: number;
  /** Optional: sell or downgrade and add the released cash to the FIRE portfolio. Off by default. */
  monetise: boolean;
  monetiseAge: number;
  /** Share of the net cash proceeds (after the loan and the CPF refund) released to the portfolio. */
  releaseShare: number;
  /** Prices for the what-if comparison. Empty = around the BTO planner's price. */
  scenarioPrices: number[];
};

export function defaultHousingSettings(): FireHousingSettings {
  return {
    includeBto: true,
    share: null,
    mortgageFromOa: 1,
    renovation: 0,
    rentSaved: 0,
    homeCosts: 0,
    investAfterKeys: null,
    appreciation: 0,
    monetise: false,
    monetiseAge: 65,
    releaseShare: 1,
    scenarioPrices: [],
  };
}

/** The CPF projection runs to 70, so a sale has to fall by then for its CPF refund to be modelled. */
export const MONETISE_AGE_RANGE = { min: 45, max: 70 } as const;

export type FirePlan = {
  version: 1;
  /** Used only when the profile has no date of birth. */
  manualAge: number | null;
  retirementAge: number;
  planningAge: number;
  withdrawalRate: number;
  customWithdrawalRate: number;
  /** Nominal, before fees. */
  expectedReturn: number;
  investmentFee: number;
  inflation: number;
  healthcareInflation: number;
  /** null = use the investing lines of the Budget (plus ILP premiums). */
  monthlyContribution: number | null;
  /** Nominal yearly increase in monthly contributions. */
  contributionGrowth: number;
  salaryGrowth: number;
  emergencyMonths: number;
  /** Budget the plan targets (Lean/Regular/Fat FIRE map to basic/comfortable/premium). */
  targetTier: BudgetTier;
  tierMultipliers: Record<BudgetTier, TierMultipliers>;
  expenseOverrides: Record<string, FireExpenseOverride>;
  customExpenses: FireCustomExpense[];
  /** Used when there is no recorded spending: comfortable annual spend in today's dollars. */
  manualAnnualExpenses: number | null;
  /** Scales every budget tier (set by the "annual expenses" slider; 1 = as planned line by line). */
  expenseScale: number;
  baristaMonthlyIncome: number;
  srs: {
    balance: number;
    annualContribution: number;
    accessAge: number;
    /** Tax rate applied to the taxable half of each withdrawal. */
    effectiveTaxRate: number;
  };
  cpf: {
    lifeStartAge: number;
    retirementSumGrowth: number;
    /** Take the amount allowed out at 55 into the investment portfolio. */
    withdrawAt55: boolean;
    /** OA paid towards a home loan each month (most HDB owners pay the mortgage from OA). */
    housingMonthly: number;
    /** Age the housing payments from OA end (loan fully paid). */
    housingUntilAge: number;
  };
  scenarios: { conservative: FireScenarioDelta; optimistic: FireScenarioDelta };
  housing: FireHousingSettings;
  /** Explicit opt-in to clearly-labelled sample figures (for a first look without records). */
  useSampleData: boolean;
};

export const DEFAULT_TIER_MULTIPLIERS: Record<BudgetTier, TierMultipliers> = {
  basic: { essential: 1, discretionary: 0.5 },
  comfortable: { essential: 1, discretionary: 1 },
  premium: { essential: 1.15, discretionary: 1.75 },
};

export function defaultFirePlan(): FirePlan {
  return {
    version: 1,
    manualAge: null,
    retirementAge: 50,
    planningAge: FIRE_DEFAULTS.planningAge,
    withdrawalRate: FIRE_DEFAULTS.withdrawalRate,
    customWithdrawalRate: 0.0325,
    expectedReturn: FIRE_DEFAULTS.expectedReturn,
    investmentFee: FIRE_DEFAULTS.investmentFee,
    inflation: FIRE_DEFAULTS.inflation,
    healthcareInflation: FIRE_DEFAULTS.healthcareInflation,
    monthlyContribution: null,
    contributionGrowth: FIRE_DEFAULTS.contributionGrowth,
    salaryGrowth: FIRE_DEFAULTS.salaryGrowth,
    emergencyMonths: FIRE_DEFAULTS.emergencyMonths,
    targetTier: "comfortable",
    tierMultipliers: structuredClone(DEFAULT_TIER_MULTIPLIERS),
    expenseOverrides: {},
    customExpenses: [],
    manualAnnualExpenses: null,
    expenseScale: 1,
    baristaMonthlyIncome: 1_500,
    srs: {
      balance: 0,
      annualContribution: 0,
      accessAge: SG_AGES.retirementAge,
      effectiveTaxRate: 0,
    },
    cpf: {
      lifeStartAge: CPF_RULES.payoutEligibilityAge,
      retirementSumGrowth: FIRE_DEFAULTS.retirementSumGrowth,
      withdrawAt55: true,
      housingMonthly: 0,
      housingUntilAge: 55,
    },
    scenarios: {
      conservative: { returnDelta: -0.02, inflationDelta: 0.01 },
      optimistic: { returnDelta: 0.015, inflationDelta: -0.005 },
    },
    housing: defaultHousingSettings(),
    useSampleData: false,
  };
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function nullableNum(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function isGroup(v: unknown): v is FireExpenseGroup {
  return typeof v === "string" && (FIRE_EXPENSE_GROUPS as readonly string[]).includes(v);
}

function isTier(v: unknown): v is BudgetTier {
  return v === "basic" || v === "comfortable" || v === "premium";
}

const MONEY_MAX = 1e9;

/**
 * Accepts anything (saved JSON from an older version, a half-typed form) and returns a valid plan:
 * every number clamped to a sensible range, unknown fields dropped. Never throws.
 */
export function normalizeFirePlan(raw: unknown): FirePlan {
  const d = defaultFirePlan();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const srs = (r.srs ?? {}) as Record<string, unknown>;
  const cpf = (r.cpf ?? {}) as Record<string, unknown>;
  const sc = (r.scenarios ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const tm = (r.tierMultipliers ?? {}) as Record<string, Record<string, unknown> | undefined>;

  const tierMultipliers = {} as Record<BudgetTier, TierMultipliers>;
  for (const tier of ["basic", "comfortable", "premium"] as const) {
    const t = tm[tier] ?? {};
    tierMultipliers[tier] = {
      essential: num(t.essential, d.tierMultipliers[tier].essential, 0, 5),
      discretionary: num(t.discretionary, d.tierMultipliers[tier].discretionary, 0, 5),
    };
  }

  const overrides: Record<string, FireExpenseOverride> = {};
  if (r.expenseOverrides && typeof r.expenseOverrides === "object") {
    for (const [id, o] of Object.entries(r.expenseOverrides as Record<string, unknown>)) {
      if (!o || typeof o !== "object") continue;
      const oo = o as Record<string, unknown>;
      const out: FireExpenseOverride = {};
      if (isGroup(oo.group)) out.group = oo.group;
      const rm = nullableNum(oo.retirementMonthly, 0, MONEY_MAX);
      if (rm != null) out.retirementMonthly = rm;
      if (typeof oo.endsAtRetirement === "boolean") out.endsAtRetirement = oo.endsAtRetirement;
      if (Object.keys(out).length > 0) overrides[id.slice(0, 200)] = out;
    }
  }

  const customExpenses: FireCustomExpense[] = Array.isArray(r.customExpenses)
    ? (r.customExpenses as unknown[])
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
        .slice(0, 50)
        .map((c, i) => ({
          id: typeof c.id === "string" && c.id ? c.id.slice(0, 80) : `custom-${i}`,
          label: typeof c.label === "string" ? c.label.slice(0, 80) : "",
          group: isGroup(c.group) ? c.group : "other",
          monthly: num(c.monthly, 0, 0, MONEY_MAX),
        }))
    : [];

  const planningAge = num(r.planningAge, d.planningAge, 70, 110);
  const scenario = (key: "conservative" | "optimistic"): FireScenarioDelta => ({
    returnDelta: num(sc[key]?.returnDelta, d.scenarios[key].returnDelta, -0.1, 0.1),
    inflationDelta: num(sc[key]?.inflationDelta, d.scenarios[key].inflationDelta, -0.05, 0.05),
  });

  return {
    version: 1,
    manualAge: nullableNum(r.manualAge, 16, 90),
    retirementAge: num(r.retirementAge, d.retirementAge, 25, Math.min(80, planningAge - 1)),
    planningAge,
    withdrawalRate: num(r.withdrawalRate, d.withdrawalRate, 0.005, 0.1),
    customWithdrawalRate: num(r.customWithdrawalRate, d.customWithdrawalRate, 0.005, 0.1),
    expectedReturn: num(r.expectedReturn, d.expectedReturn, -0.05, 0.2),
    investmentFee: num(r.investmentFee, d.investmentFee, 0, 0.05),
    inflation: num(r.inflation, d.inflation, -0.02, 0.15),
    healthcareInflation: num(r.healthcareInflation, d.healthcareInflation, -0.02, 0.2),
    monthlyContribution: nullableNum(r.monthlyContribution, 0, MONEY_MAX),
    contributionGrowth: num(r.contributionGrowth, d.contributionGrowth, -0.2, 0.3),
    salaryGrowth: num(r.salaryGrowth, d.salaryGrowth, -0.2, 0.3),
    emergencyMonths: num(r.emergencyMonths, d.emergencyMonths, 0, 36),
    targetTier: isTier(r.targetTier) ? r.targetTier : d.targetTier,
    tierMultipliers,
    expenseOverrides: overrides,
    customExpenses,
    manualAnnualExpenses: nullableNum(r.manualAnnualExpenses, 0, MONEY_MAX),
    expenseScale: num(r.expenseScale, 1, 0.2, 5),
    baristaMonthlyIncome: num(r.baristaMonthlyIncome, d.baristaMonthlyIncome, 0, MONEY_MAX),
    srs: {
      balance: num(srs.balance, 0, 0, MONEY_MAX),
      annualContribution: num(srs.annualContribution, 0, 0, MONEY_MAX),
      accessAge: num(srs.accessAge, d.srs.accessAge, 55, 70),
      effectiveTaxRate: num(srs.effectiveTaxRate, 0, 0, 0.24),
    },
    cpf: {
      lifeStartAge: Math.round(
        num(cpf.lifeStartAge, d.cpf.lifeStartAge, CPF_RULES.payoutEligibilityAge, CPF_RULES.latestPayoutStartAge)
      ),
      retirementSumGrowth: num(cpf.retirementSumGrowth, d.cpf.retirementSumGrowth, 0, 0.1),
      withdrawAt55: typeof cpf.withdrawAt55 === "boolean" ? cpf.withdrawAt55 : d.cpf.withdrawAt55,
      housingMonthly: num(cpf.housingMonthly, 0, 0, 100_000),
      housingUntilAge: num(cpf.housingUntilAge, d.cpf.housingUntilAge, 25, 90),
    },
    scenarios: { conservative: scenario("conservative"), optimistic: scenario("optimistic") },
    housing: normalizeHousing(r.housing),
    useSampleData: r.useSampleData === true,
  };
}

function normalizeHousing(raw: unknown): FireHousingSettings {
  const d = defaultHousingSettings();
  if (!raw || typeof raw !== "object") return d;
  const h = raw as Record<string, unknown>;
  return {
    includeBto: typeof h.includeBto === "boolean" ? h.includeBto : d.includeBto,
    share: nullableNum(h.share, 0, 1),
    mortgageFromOa: num(h.mortgageFromOa, d.mortgageFromOa, 0, 1),
    renovation: num(h.renovation, 0, 0, 1_000_000),
    rentSaved: num(h.rentSaved, 0, 0, 100_000),
    homeCosts: num(h.homeCosts, 0, 0, 100_000),
    investAfterKeys: nullableNum(h.investAfterKeys, 0, MONEY_MAX),
    appreciation: num(h.appreciation, 0, -0.05, 0.1),
    monetise: h.monetise === true,
    monetiseAge: Math.round(num(h.monetiseAge, d.monetiseAge, MONETISE_AGE_RANGE.min, MONETISE_AGE_RANGE.max)),
    releaseShare: num(h.releaseShare, d.releaseShare, 0, 1),
    scenarioPrices: Array.isArray(h.scenarioPrices)
      ? (h.scenarioPrices as unknown[])
          .map((v) => num(v, NaN, 0, 5_000_000))
          .filter((v) => Number.isFinite(v) && v > 0)
          .slice(0, 3)
      : [],
  };
}
