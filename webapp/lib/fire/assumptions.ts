/**
 * Singapore retirement rules used by the FIRE planner — one dated, sourced place.
 *
 * Everything here is a regulatory figure or a published estimate that changes over time.
 * Nothing in this file is personal data. Re-check each figure against the cited source every
 * January (CPF Board announces retirement sums in the Budget, interest rates quarterly).
 *
 * CPF contribution / allocation rates and the CPF interest engine are NOT duplicated here: the
 * planner reuses `lib/finance/cpf.ts` and `lib/finance/cpf-interest.ts`, which the CPF Outlook,
 * Year and BTO pages already use.
 */

export const FIRE_ASSUMPTIONS_AS_OF = "2026-12-07";

export type SourcedFigure = { label: string; url: string };

export const FIRE_SOURCES = {
  retirementSums: {
    label: "CPF Board — retirement sums (BRS/FRS/ERS) by cohort",
    url: "https://www.cpf.gov.sg/member/infohub/educational-resources/your-complete-guide-to-retirement-planning-in-singapore",
  },
  cpfLifeDeferral: {
    label: "CPF Board — deferring CPF LIFE payouts (up to 7% a year, to age 70)",
    url: "https://www.cpf.gov.sg/member/infohub/educational-resources/should-you-defer-your-cpf-life-payouts",
  },
  cpfLifePayouts: {
    label: "CPF Board — how much CPF LIFE payouts can I get",
    url: "https://www.cpf.gov.sg/service/article/how-much-cpf-payouts-can-i-get-every-month",
  },
  withdrawal55: {
    label: "CPF Board — withdrawing CPF savings from age 55",
    url: "https://cpf.gov.sg/member/infohub/educational-resources/can-you-withdraw-your-cpf-at-55",
  },
  interest: {
    label: "CPF Board — CPF interest rates (4% floor to 31 Dec 2027)",
    url: "https://www.cpf.gov.sg/service/article/what-are-the-cpf-interest-rates",
  },
  bhs: {
    label: "CPF Board — Basic Healthcare Sum",
    url: "https://www.cpf.gov.sg/service/article/what-is-the-basic-healthcare-sum",
  },
  srs: {
    label: "IRAS — tax on SRS withdrawals",
    url: "https://www.iras.gov.sg/taxes/individual-income-tax/employees/deductions-for-individuals/special-tax-schemes/tax-on-srs-withdrawal",
  },
  retirementAge: {
    label: "CPF Board — retirement age changes and the CPF payout eligibility age",
    url: "https://www.cpf.gov.sg/member/infohub/educational-resources/does-raising-the-singapore-retirement-age-affect-the-cpf-payout-eligibility-age",
  },
  inflation: {
    label: "MAS — Macroeconomic Review, Oct 2026 (core inflation outlook)",
    url: "https://www.mas.gov.sg/publications/macroeconomic-review/2026/volume-xxv-issue-4-oct-2026",
  },
  moneysense: {
    label: "MoneySense — determine your retirement needs",
    url: "https://www.moneysense.gov.sg/legacy-planning/retirement-needs/",
  },
  withdrawalRate: {
    label: "Morningstar — safe withdrawal rates for early retirees",
    url: "https://www.morningstar.com/retirement/how-much-can-you-safely-withdraw-if-you-retire-early",
  },
} as const satisfies Record<string, SourcedFigure>;

/** Retirement sums for members turning 55 in a given year (fixed for that cohort for life). */
export type RetirementSums = { brs: number; frs: number; ers: number };

/** Published cohorts. ERS is 2× FRS from the 2025 cohort onwards. */
export const PUBLISHED_RETIREMENT_SUMS: Readonly<Record<number, RetirementSums>> = {
  2025: { brs: 106_500, frs: 213_000, ers: 426_000 },
  2026: { brs: 110_200, frs: 220_400, ers: 440_800 },
  2027: { brs: 114_100, frs: 228_200, ers: 456_400 },
};

const LATEST_PUBLISHED_COHORT = 2027;
const EARLIEST_PUBLISHED_COHORT = 2025;

/**
 * Retirement sums for the year a member turns 55. Cohorts after the latest published one grow at
 * `growth` a year (an assumption — CPF has raised the FRS by about 3.5% a year recently). Earlier
 * cohorts than we hold use the earliest published row (the planner is for people not yet 55).
 */
export function retirementSumsForCohort(cohortYear: number, growth: number): RetirementSums {
  const published = PUBLISHED_RETIREMENT_SUMS[cohortYear];
  if (published) return published;
  if (!Number.isFinite(cohortYear) || cohortYear < EARLIEST_PUBLISHED_COHORT) {
    return PUBLISHED_RETIREMENT_SUMS[EARLIEST_PUBLISHED_COHORT]!;
  }
  const base = PUBLISHED_RETIREMENT_SUMS[LATEST_PUBLISHED_COHORT]!;
  const g = Number.isFinite(growth) ? Math.max(0, growth) : 0;
  const factor = Math.pow(1 + g, cohortYear - LATEST_PUBLISHED_COHORT);
  const frs = Math.round((base.frs * factor) / 100) * 100;
  return { brs: frs / 2, frs, ers: frs * 2 };
}

/** Basic Healthcare Sum for 2026 (MediSave cap for members under 65). */
export const BHS_2026 = 79_000;
export const BHS_BASE_YEAR = 2026;

export function bhsForYear(year: number, growth: number): number {
  const g = Number.isFinite(growth) ? Math.max(0, growth) : 0;
  return BHS_2026 * Math.pow(1 + g, Math.max(0, year - BHS_BASE_YEAR));
}

export const CPF_RULES = {
  /** RA is formed and the first withdrawal opens from this age. */
  raFormationAge: 55,
  /** Withdrawable at 55 even if the FRS is not met. */
  unconditionalWithdrawal: 5_000,
  /** CPF LIFE payout eligibility age (not linked to the retirement age). */
  payoutEligibilityAge: 65,
  latestPayoutStartAge: 70,
  /** Payouts rise by UP TO this much for each year deferred past 65 (depends on plan and gender). */
  deferralIncreasePerYear: 0.07,
} as const;

/**
 * CPF Board's illustrative CPF LIFE Standard Plan payouts from 65 for the 2026 cohort, by how much
 * was set aside in the RA at 55 (about $950 at BRS, $1,780 at FRS, $3,440 at ERS a month, assuming
 * 4% interest). Expressed as multiples of that cohort's FRS so other cohorts can scale them.
 * Treat results as estimates — CPF's Monthly Payout Estimator gives the official figure.
 */
export const CPF_LIFE_PAYOUT_ANCHORS: readonly { frsMultiple: number; monthly: number }[] = [
  { frsMultiple: 0, monthly: 0 },
  { frsMultiple: 0.5, monthly: 950 },
  { frsMultiple: 1, monthly: 1_780 },
  { frsMultiple: 2, monthly: 3_440 },
];
export const CPF_LIFE_ANCHOR_FRS = 220_400;

export const SRS_RULES = {
  /** Statutory retirement age for members whose first SRS contribution was on/after 1 Jul 2026. */
  statutoryRetirementAgeFromJul2026: 64,
  /** Only half of a withdrawal at/after the statutory retirement age is taxable. */
  taxableShareAtRetirement: 0.5,
  earlyWithdrawalPenalty: 0.05,
  /** Penalty-free withdrawals can be spread over this many years. */
  spreadYears: 10,
  annualCapCitizenPr: 15_300,
} as const;

export const SG_AGES = {
  retirementAge: 64,
  reemploymentAge: 69,
  /** Planned by 2030. */
  retirementAgeTarget: 65,
  reemploymentAgeTarget: 70,
} as const;

/** Planner defaults — assumptions the user can change, with the reasoning shown in the UI. */
export const FIRE_DEFAULTS = {
  /** Slightly above MAS's 1.5–2.5% outlook, for prudence over decades. */
  inflation: 0.025,
  /** Healthcare costs have risen faster than headline inflation; MoneySense advises planning for it separately. */
  healthcareInflation: 0.05,
  /** Long retirements need lower starting rates than the 30-year "4% rule". */
  withdrawalRate: 0.035,
  /** Nominal, before fees — a balanced/equity-heavy long-run assumption. */
  expectedReturn: 0.065,
  investmentFee: 0.004,
  contributionGrowth: 0.03,
  salaryGrowth: 0.03,
  retirementSumGrowth: 0.035,
  emergencyMonths: 6,
  planningAge: 95,
} as const;
