import type { BnplPlan } from "@/lib/types";

export const COMPUTED_BNPL_LABEL = "Buy Now Pay Later";

export function defaultBnplPlan(): BnplPlan {
  return { name: "", totalAmount: 0, tenureMonths: 1, amount: 0, monthsPaid: 0 };
}

/**
 * Monthly Buy Now Pay Later commitment for `ym` — the budget line's allocation.
 *
 * A plan counts when it was added on or before the month AND it is either still
 * running (months paid < tenure) or had an instalment recorded in that month
 * (so the month the final instalment is paid still budgets for it).
 *
 * @param paidPlanIdsInMonth ids of BNPL plans with a payment dated in `ym`.
 */
export function bnplMonthlyForMonth(
  plans: BnplPlan[],
  ym: string,
  paidPlanIdsInMonth: ReadonlySet<string> = new Set()
): number {
  return plans.reduce((sum, p) => {
    if (p.createdAt && p.createdAt.slice(0, 7) > ym) return sum;
    const active = p.monthsPaid < p.tenureMonths;
    const paidThisMonth = p.id != null && paidPlanIdsInMonth.has(p.id);
    return active || paidThisMonth ? sum + (p.amount > 0 ? p.amount : 0) : sum;
  }, 0);
}
