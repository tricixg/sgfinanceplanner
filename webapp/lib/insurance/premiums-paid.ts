import { monIdx, ymFromMonIdx } from "@/lib/finance/helpers";
import { FREQUENCIES, dueYmd, premiumOn } from "@/lib/insurance/policy";
import type { IlpPolicy, InsurancePolicy, Loan } from "@/lib/types";

export type RecordedPremium = { spentAt: string; amount: number };

export type PremiumsPaid = {
  total: number;
  recordedCount: number;
  /** Total typed in for the time before the app, when there is one. */
  paidBefore: number | null;
  /** Due dates counted as paid without a recorded payment: before the app, or by an instalment plan. */
  assumedCount: number;
  /** Due dates since the policy was added that have no payment recorded. */
  missing: string[];
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Premiums paid to the insurer up to `today`. Recorded payments count at their real amount. Due
 * dates from before the policy was added to the app (`addedOn`) count as paid at the current price,
 * unless the policy has its own total for that time.
 * A linked instalment plan has paid the premium due before the plan's last month; a later one
 * needs its own plan.
 */
export function premiumsPaid(
  p: InsurancePolicy,
  opts: { addedOn: string; payments: readonly RecordedPremium[]; loan?: Loan | null; today: string }
): PremiumsPaid {
  const { addedOn, loan, today } = opts;
  const paidBefore = p.paidBeforeAmount ?? null;
  // The amount typed in already includes any payment recorded for that time.
  const paid = opts.payments.filter(
    (x) => x.spentAt <= today && (paidBefore === null || x.spentAt >= addedOn)
  );
  const paidMonths = paid.map((x) => monIdx(x.spentAt.slice(0, 7)));
  const months = FREQUENCIES[p.frequency ?? "monthly"].months;
  const start = p.startDate ?? addedOn;
  let assumed = paidBefore ?? 0;
  let assumedCount = 0;
  const missing: string[] = [];

  for (let i = monIdx(start.slice(0, 7)); i <= monIdx(today.slice(0, 7)); i += months) {
    const due = dueYmd(p, ymFromMonIdx(i));
    if (due < start || (paidBefore !== null && due < addedOn)) continue;
    if (due > today || (p.premiumEndDate && due > p.premiumEndDate) || (p.endDate && due > p.endDate)) break;
    if (paidMonths.some((m) => m >= i && m < i + months)) continue;
    const byPlan = loan && (!loan.end || due.slice(0, 7) < loan.end);
    if (due < addedOn || byPlan) {
      assumed += premiumOn(p, due);
      assumedCount++;
    } else if (!p.ended) {
      missing.push(due);
    }
  }
  return {
    total: round2(paid.reduce((s, x) => s + x.amount, 0) + assumed),
    recordedCount: paid.length,
    paidBefore,
    assumedCount,
    missing,
  };
}

/** ILPs only store a start month; the first deduction is taken to be the month after it. */
export function ilpAsPolicy(p: IlpPolicy): InsurancePolicy {
  return {
    name: p.planName,
    insurer: p.insurer,
    monthlyPremium: p.monthlyPremium,
    notes: "",
    deductionDay: p.deductionDay,
    startDate: p.policyStartYm ? `${ymFromMonIdx(monIdx(p.policyStartYm) + 1)}-01` : null,
  };
}
