import { bhsForYear, retirementSumsForCohort, SRS_RULES } from "@/lib/fire/assumptions";
import { residentRates, roundCents } from "@/lib/tax/calc";
import { estimateTax, type TaxEstimate, type TaxEstimateInput } from "@/lib/tax/estimate";
import type { TaxDeductionLine } from "@/lib/tax/types";

/**
 * Tax-saver: what putting money into CPF, SRS or donations before 31 December does to next
 * year's tax. Every figure is the difference between two `estimateTax` runs, so the relief cap,
 * tax bands and rebate always match the estimate it sits under.
 */

/** Relief for cash top-ups to your own CPF, per year (IRAS). */
export const CPF_TOP_UP_SELF_CAP = 8_000;
/** Separate relief for cash top-ups to family members' CPF, per year (IRAS). */
export const CPF_TOP_UP_FAMILY_CAP = 8_000;
/** Donations to approved IPCs are deducted at this multiple (extended to 31 Dec 2029). */
export const DONATION_MULTIPLE = 2.5;
/** Slider range only: donations have no yearly cap. */
export const DONATION_SLIDER_MAX = 5_000;
/** At or below this share saved, tying the money up for decades is hard to justify for tax alone. */
export const LOW_SAVING_RATE = 0.035;

export type SaverOption = "cpfSelf" | "cpfFamily" | "srs" | "donation";
export const SAVER_OPTIONS: readonly SaverOption[] = ["cpfSelf", "cpfFamily", "srs", "donation"];
/** Cash put into each option. */
export type SaverPlan = Record<SaverOption, number>;
export const EMPTY_SAVER_PLAN: SaverPlan = { cpfSelf: 0, cpfFamily: 0, srs: 0, donation: 0 };

const LINE_LABEL: Record<SaverOption, string> = {
  cpfSelf: "CPF cash top-up (self)",
  cpfFamily: "CPF cash top-up (family)",
  srs: "SRS contributions",
  donation: "Donations",
};

/** Which option an existing deduction line already uses up, if any. */
export function saverOptionOfLine(line: TaxDeductionLine): SaverOption | null {
  if (line.group === "donation") return "donation";
  if (line.group !== "relief") return null;
  if (/\bsrs\b|supplementary retirement/i.test(line.label)) return "srs";
  if (/top[\s-]*up/i.test(line.label)) {
    return /family|parent|mother|father|spouse|wife|husband|sibling|grand/i.test(line.label)
      ? "cpfFamily"
      : "cpfSelf";
  }
  return null;
}

/**
 * How much more can still go into each option this year with relief. Lines already in the
 * deductions use up their option's cap. A top-up for yourself also needs space in your own
 * accounts: SA up to the Full Retirement Sum or MediSave up to the Basic Healthcare Sum.
 */
export function saverRoom(
  deductions: TaxDeductionLine[],
  incomeYear: number,
  balances: { sa: number; ma: number }
): SaverPlan {
  const used = (o: SaverOption) =>
    deductions.reduce((s, l) => s + (saverOptionOfLine(l) === o ? Math.max(0, l.amount) : 0), 0);
  const left = (cap: number, o: SaverOption) => Math.max(0, roundCents(cap - used(o)));
  const accountSpace =
    Math.max(0, retirementSumsForCohort(incomeYear, 0).frs - balances.sa) +
    Math.max(0, bhsForYear(incomeYear, 0) - balances.ma);
  return {
    cpfSelf: roundCents(Math.min(left(CPF_TOP_UP_SELF_CAP, "cpfSelf"), accountSpace)),
    cpfFamily: left(CPF_TOP_UP_FAMILY_CAP, "cpfFamily"),
    srs: left(SRS_RULES.annualCapCitizenPr, "srs"),
    donation: Infinity,
  };
}

/** The plan with each amount kept between 0 and its remaining room. */
export function clampPlan(plan: SaverPlan, room: SaverPlan): SaverPlan {
  const out = { ...EMPTY_SAVER_PLAN };
  for (const o of SAVER_OPTIONS) out[o] = roundCents(Math.min(room[o], Math.max(0, plan[o] || 0)));
  return out;
}

/** Deduction lines the plan adds to the tax return. */
export function saverLines(plan: SaverPlan): TaxDeductionLine[] {
  return SAVER_OPTIONS.filter((o) => plan[o] > 0).map((o) => ({
    group: o === "donation" ? "donation" : "relief",
    label: LINE_LABEL[o],
    amount: roundCents(plan[o] * (o === "donation" ? DONATION_MULTIPLE : 1)),
  }));
}

export type SaverResult = {
  before: TaxEstimate;
  after: TaxEstimate;
  /** Total cash put in. */
  cash: number;
  saved: number;
  /** Tax each option would save if it were the only one used. */
  alone: SaverPlan;
};

export function runSaver(input: TaxEstimateInput, plan: SaverPlan): SaverResult {
  const withPlan = (p: SaverPlan) =>
    estimateTax({ ...input, otherDeductions: [...input.otherDeductions, ...saverLines(p)] });
  const before = estimateTax(input);
  const after = withPlan(plan);
  const alone = { ...EMPTY_SAVER_PLAN };
  for (const o of SAVER_OPTIONS) {
    if (plan[o] <= 0) continue;
    alone[o] = roundCents(before.tax - withPlan({ ...EMPTY_SAVER_PLAN, [o]: plan[o] }).tax);
  }
  return {
    before,
    after,
    cash: roundCents(SAVER_OPTIONS.reduce((s, o) => s + plan[o], 0)),
    saved: roundCents(before.tax - after.tax),
    alone,
  };
}

/**
 * The tax band the next dollar of relief comes out of: its rate, how much relief fits before
 * dropping to the band below, and that band's rate.
 */
export function topBand(
  chargeable: number,
  ya: number
): { rate: number; room: number; nextRate: number } {
  let lower = 0;
  let nextRate = 0;
  for (const [upper, rate] of residentRates(ya)) {
    if (chargeable <= upper) return { rate, room: roundCents(Math.max(0, chargeable - lower)), nextRate };
    lower = upper;
    nextRate = rate;
  }
  return { rate: 0, room: 0, nextRate: 0 };
}

/** How good the tax saving is for the money put in. */
export type SaverVerdict = "none" | "low" | "good";

export function saverVerdict(saved: number, amount: number): SaverVerdict {
  if (amount <= 0 || saved <= 0) return "none";
  return saved / amount <= LOW_SAVING_RATE + 1e-9 ? "low" : "good";
}

/** Whole days from `todayYmd` to 31 December of the income year; negative once it has passed. */
export function daysToDeadline(todayYmd: string, incomeYear: number): number {
  return Math.round((Date.parse(`${incomeYear}-12-31T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / 86_400_000);
}
