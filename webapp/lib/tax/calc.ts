import { addMonthsYm } from "@/lib/finance/calendar";
import type {
  TaxAssessment,
  TaxDeductionGroup,
  TaxDueRow,
  TaxInstalment,
} from "@/lib/tax/types";

export function roundCents(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const sum = (xs: number[]) => roundCents(xs.reduce((s, x) => s + (Number(x) || 0), 0));

export function totalIncome(a: Pick<TaxAssessment, "incomeLines">): number {
  return sum(a.incomeLines.map((l) => l.amount));
}

export function totalDeductions(
  a: Pick<TaxAssessment, "deductionLines">,
  group?: TaxDeductionGroup
): number {
  return sum(
    a.deductionLines.filter((l) => !group || l.group === group).map((l) => l.amount)
  );
}

export function chargeableIncome(
  a: Pick<TaxAssessment, "incomeLines" | "deductionLines">
): number {
  return Math.max(0, roundCents(totalIncome(a) - totalDeductions(a)));
}

/** [upper bound of band, rate for income in this band]. Last band is open-ended. */
type Band = [number, number];

/** Resident individual rates, YA 2017 – YA 2023. */
const RATES_YA2017: Band[] = [
  [20_000, 0],
  [30_000, 0.02],
  [40_000, 0.035],
  [80_000, 0.07],
  [120_000, 0.115],
  [160_000, 0.15],
  [200_000, 0.18],
  [240_000, 0.19],
  [280_000, 0.195],
  [320_000, 0.2],
  [Infinity, 0.22],
];

/** Resident individual rates from YA 2024. */
const RATES_YA2024: Band[] = [
  [20_000, 0],
  [30_000, 0.02],
  [40_000, 0.035],
  [80_000, 0.07],
  [120_000, 0.115],
  [160_000, 0.15],
  [200_000, 0.18],
  [240_000, 0.19],
  [280_000, 0.195],
  [320_000, 0.2],
  [500_000, 0.22],
  [1_000_000, 0.23],
  [Infinity, 0.24],
];

export function residentRates(ya: number): Band[] {
  return ya >= 2024 ? RATES_YA2024 : RATES_YA2017;
}

export type TaxComputationLine = { label: string; tax: number };

/**
 * Resident tax on chargeable income, laid out like the notice of assessment:
 * "First 40,000.00 → 550.00" (tax on every full band below), then
 * "Next 1,991.00 @ 7% → 139.37".
 */
export function computeResidentTax(
  chargeable: number,
  ya: number
): { lines: TaxComputationLine[]; grossTax: number } {
  const income = Math.max(0, roundCents(chargeable));
  const bands = residentRates(ya);
  let lower = 0;
  let taxOnFullBands = 0;
  for (const [upper, rate] of bands) {
    if (income <= upper) {
      const next = roundCents(income - lower);
      const nextTax = roundCents(next * rate);
      const fmt = (n: number) =>
        n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const lines: TaxComputationLine[] = [];
      if (lower > 0) lines.push({ label: `First ${fmt(lower)}`, tax: roundCents(taxOnFullBands) });
      if (next > 0) {
        const pct = roundCents(rate * 100);
        lines.push({ label: `Next ${fmt(next)} @ ${pct}%`, tax: nextTax });
      }
      return { lines, grossTax: roundCents(taxOnFullBands + nextTax) };
    }
    taxOnFullBands += (upper - lower) * rate;
    lower = upper;
  }
  return { lines: [], grossTax: 0 };
}

/** Estimated tax payable: gross resident tax less rebate, never below 0. */
export function estimatedTaxPayable(
  a: Pick<TaxAssessment, "incomeLines" | "deductionLines" | "rebate" | "yearOfAssessment">
): number {
  const { grossTax } = computeResidentTax(chargeableIncome(a), a.yearOfAssessment);
  return Math.max(0, roundCents(grossTax - (a.rebate || 0)));
}

/**
 * GIRO plan: `count` monthly instalments from `startYm`, each the total divided
 * evenly and rounded to the cent; the last one takes the rounding difference
 * (689.37 over 12 → 11 × 57.45, then 57.42).
 */
export function buildInstalmentPlan(
  total: number,
  count: number,
  startYm: string
): TaxInstalment[] {
  const n = Math.max(1, Math.min(24, Math.floor(count) || 1));
  const amount = roundCents(Math.max(0, total));
  const each = roundCents(amount / n);
  const plan: TaxInstalment[] = [];
  for (let i = 0; i < n; i++) {
    const isLast = i === n - 1;
    plan.push({
      seq: i + 1,
      dueMonth: addMonthsYm(startYm, i),
      amount: isLast ? Math.max(0, roundCents(amount - each * (n - 1))) : each,
    });
  }
  return plan;
}

export function instalmentsTotal(list: TaxInstalment[]): number {
  return sum(list.map((i) => i.amount));
}

/** Paid by a linked expense, or marked paid without one. */
export function isInstalmentPaid(i: Pick<TaxInstalment, "payment" | "markedPaidOn">): boolean {
  return Boolean(i.payment || i.markedPaidOn);
}

/** Linked payments count at their amount; marked-paid instalments at the instalment amount. */
export function paidTotal(list: TaxInstalment[]): number {
  return sum(
    list.map((i) => (i.payment ? i.payment.amount : i.markedPaidOn ? i.amount : 0))
  );
}

/** Instalments due in `ym`, across every assessment, for the Recurring page. */
export function taxRowsForMonth(assessments: TaxAssessment[], ym: string): TaxDueRow[] {
  const rows: TaxDueRow[] = [];
  for (const a of assessments) {
    if (!a.id) continue;
    for (const inst of a.instalments) {
      if (!inst.id || inst.dueMonth !== ym) continue;
      rows.push({
        assessmentId: a.id,
        yearOfAssessment: a.yearOfAssessment,
        instalmentId: inst.id,
        seq: inst.seq,
        count: a.instalments.length,
        dueMonth: inst.dueMonth,
        amount: inst.amount,
        deductionDay: a.deductionDay,
        defaultFinancialAccountId: a.defaultFinancialAccountId,
        budgetCategory: a.budgetCategory,
        paymentMethod: a.paymentMethod,
        payment: inst.payment ?? null,
        markedPaidOn: inst.markedPaidOn ?? null,
      });
    }
  }
  return rows.sort((x, y) => x.yearOfAssessment - y.yearOfAssessment || x.seq - y.seq);
}
