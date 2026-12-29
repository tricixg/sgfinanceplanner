import { clampDay, monIdx, ymFromMonIdx } from "@/lib/finance/helpers";
import type {
  InsuranceBenefitKind,
  InsuranceFrequency,
  InsurancePolicy,
  InsurancePolicyType,
  Loan,
} from "@/lib/types";

export const POLICY_TYPES: Record<InsurancePolicyType, string> = {
  term: "Term life",
  critical: "Critical illness",
  accident: "Personal accident",
  health: "Hospital / health",
  life: "Whole life / endowment",
  other: "Other",
};

export const FREQUENCIES: Record<
  InsuranceFrequency,
  { label: string; per: string; months: number }
> = {
  monthly: { label: "Monthly", per: "mo", months: 1 },
  quarterly: { label: "Quarterly", per: "quarter", months: 3 },
  half_yearly: { label: "Half-yearly", per: "half-year", months: 6 },
  yearly: { label: "Yearly", per: "yr", months: 12 },
};

export const BENEFIT_KINDS: Record<InsuranceBenefitKind, string> = {
  death: "Death",
  disability: "Disability",
  critical: "Critical illness",
  accident: "Accident",
  medical: "Medical costs",
  other: "Other",
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function billing(p: InsurancePolicy) {
  return FREQUENCIES[p.frequency ?? "monthly"];
}

/** Amount billed each time; policies saved before the details existed only have a monthly figure. */
export function billedPremium(p: InsurancePolicy): number {
  return p.premiumAmount ?? p.monthlyPremium;
}

export function yearlyPremium(p: InsurancePolicy): number {
  return p.ended ? 0 : round2((billedPremium(p) * 12) / billing(p).months);
}

/**
 * What Budget should count per month. Zero when an instalment plan pays the premium: that plan is
 * already counted under Debts & Loans.
 */
export function budgetPremium(p: InsurancePolicy): number {
  if (p.ended || p.instalmentLoanId) return 0;
  return round2(billedPremium(p) / billing(p).months);
}

export function withBudgetPremium(p: InsurancePolicy): InsurancePolicy {
  return { ...p, monthlyPremium: budgetPremium(p) };
}

/** Day of month the premium is charged: the chosen day, else (non-monthly) the start date's day. */
export function insuranceDueDay(p: InsurancePolicy): number | undefined {
  if (p.deductionDay) return p.deductionDay;
  return billing(p).months > 1 && p.startDate ? Number(p.startDate.slice(8, 10)) : undefined;
}

function isBillingMonth(p: InsurancePolicy, ym: string): boolean {
  if (!p.startDate) return false;
  const diff = monIdx(ym) - monIdx(p.startDate.slice(0, 7));
  return diff >= 0 && diff % billing(p).months === 0;
}

/**
 * Premium to pay in `ym` itself (Recurring, calendar): the full bill in the month it falls due and
 * nothing in between. Without a start date the due month is unknown, so the monthly share is used.
 */
export function insurancePremiumDue(p: InsurancePolicy, ym: string): number {
  if (p.monthlyPremium <= 0) return 0;
  if (billing(p).months === 1 || !p.startDate) return p.monthlyPremium;
  if (!isBillingMonth(p, ym)) return 0;
  const due = dueYmd(p, ym);
  return p.premiumEndDate && due > p.premiumEndDate ? 0 : premiumOn(p, due);
}

export function dueYmd(p: InsurancePolicy, ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(clampDay(y, m - 1, insuranceDueDay(p) ?? 1)).padStart(2, "0")}`;
}

/** Amount billed on a date, allowing for a known price change. */
export function premiumOn(p: InsurancePolicy, ymd: string): number {
  return p.premiumChangeOn && p.premiumChangeAmount != null && ymd >= p.premiumChangeOn
    ? p.premiumChangeAmount
    : billedPremium(p);
}

/** Next premium date from `today` on, or null when it can't be worked out or no more are due. */
export function nextPremium(
  p: InsurancePolicy,
  today: string
): { date: string; amount: number } | null {
  const months = billing(p).months;
  if (p.ended || !insuranceDueDay(p) || (months > 1 && !p.startDate)) return null;
  const from = monIdx(today.slice(0, 7));
  for (let i = from; i <= from + 12; i++) {
    const ym = ymFromMonIdx(i);
    if (months > 1 && !isBillingMonth(p, ym)) continue;
    const date = dueYmd(p, ym);
    if (date < today || (p.startDate && date < p.startDate)) continue;
    if (p.premiumEndDate && date > p.premiumEndDate) return null;
    return { date, amount: premiumOn(p, date) };
  }
  return null;
}

function isInForce(p: InsurancePolicy, today: string): boolean {
  return !p.ended && (!p.endDate || p.endDate > today);
}

/** Cover per kind across policies in force. Kinds can share one payout, so never add them up. */
export function coverTotals(
  policies: readonly InsurancePolicy[],
  today: string
): Record<InsuranceBenefitKind, number> {
  const out = { death: 0, disability: 0, critical: 0, accident: 0, medical: 0, other: 0 };
  for (const p of policies) {
    if (!isInForce(p, today)) continue;
    for (const b of p.benefits ?? []) out[b.kind] += b.amount;
  }
  return out;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** A yearly bill needs planning for; a monthly one does not. */
const RENEWAL_NOTICE_DAYS = 60;

export type PolicyAlert = {
  kind: "plan-missing" | "plan-finished" | "renewal" | "price-passed" | "expired";
  /** Date the alert is about, when there is one. */
  date?: string;
  amount?: number;
};

export function policyAlerts(
  p: InsurancePolicy,
  loans: readonly Loan[],
  today: string
): PolicyAlert[] {
  if (p.ended) return [];
  if (p.endDate && p.endDate <= today) return [{ kind: "expired", date: p.endDate }];
  const out: PolicyAlert[] = [];
  if (p.instalmentLoanId) {
    const loan = loans.find((l) => l.id === p.instalmentLoanId);
    if (!loan || (loan.end && loan.end < today.slice(0, 7))) out.push({ kind: "plan-finished" });
  } else if (p.premiumAmount && p.monthlyPremium <= 0) {
    // The linked plan was deleted, which clears the link but not the zero in Budget.
    out.push({ kind: "plan-missing" });
  }
  if (p.premiumChangeOn && p.premiumChangeOn <= today) {
    out.push({ kind: "price-passed", date: p.premiumChangeOn, amount: p.premiumChangeAmount ?? undefined });
  }
  const next = nextPremium(p, today);
  if (next && billing(p).months > 1 && daysBetween(today, next.date) <= RENEWAL_NOTICE_DAYS) {
    out.push({ kind: "renewal", ...next });
  }
  return out;
}

/** Why a policy can't be saved yet, or null. */
export function policyProblem(p: InsurancePolicy): string | null {
  if (!p.name.trim()) return "Give the policy a name.";
  if (billing(p).months > 1 && !p.startDate) {
    return "Add the start date so the app knows which month the premium is due.";
  }
  if (p.startDate && p.endDate && p.endDate <= p.startDate) return "Cover must end after it starts.";
  if (Boolean(p.premiumChangeOn) !== (p.premiumChangeAmount != null)) {
    return "A price change needs both a date and a new premium.";
  }
  return null;
}
