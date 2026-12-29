import { BENEFIT_KINDS, FREQUENCIES, POLICY_TYPES } from "@/lib/insurance/policy";
import type { InsuranceBenefit, InsurancePolicy } from "@/lib/types";

const isKey = <K extends string>(map: Record<K, unknown>, v: unknown): v is K =>
  typeof v === "string" && Object.hasOwn(map, v);
const date = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const amount = (v: unknown) => (v == null ? null : Number(v));

function cleanBenefits(raw: unknown): InsuranceBenefit[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((b) => {
    const value = Number(b?.amount);
    if (!isKey(BENEFIT_KINDS, b?.kind) || !Number.isFinite(value) || value < 0) return [];
    return [{ kind: b.kind, label: String(b.label ?? ""), amount: value }];
  });
}

/** Policy details (migrations 110 and 111) from an insurance_policies row. */
export function insuranceDetailsFromRow(row: Record<string, unknown>): Partial<InsurancePolicy> {
  return {
    policyNo: String(row.policy_no ?? ""),
    policyType: isKey(POLICY_TYPES, row.policy_type) ? row.policy_type : "other",
    ended: row.ended === true,
    startDate: date(row.start_date),
    endDate: date(row.end_date),
    premiumEndDate: date(row.premium_end_date),
    frequency: isKey(FREQUENCIES, row.frequency) ? row.frequency : "monthly",
    premiumAmount: amount(row.premium_amount),
    premiumChangeOn: date(row.premium_change_on),
    premiumChangeAmount: amount(row.premium_change_amount),
    paidBeforeAmount: amount(row.paid_before_amount),
    instalmentLoanId: row.instalment_loan_id ? String(row.instalment_loan_id) : null,
    benefits: cleanBenefits(row.benefits),
  };
}

/**
 * Columns to write. A field the sender left out is not written, so a tab opened before the
 * details existed can't blank them.
 */
export function insuranceDetailsToRow(p: InsurancePolicy): Record<string, unknown> {
  const all: Record<string, unknown> = {
    policy_no: p.policyNo,
    policy_type: p.policyType,
    ended: p.ended,
    start_date: p.startDate === undefined ? undefined : p.startDate || null,
    end_date: p.endDate === undefined ? undefined : p.endDate || null,
    premium_end_date: p.premiumEndDate === undefined ? undefined : p.premiumEndDate || null,
    frequency: p.frequency,
    premium_amount: p.premiumAmount,
    premium_change_on: p.premiumChangeOn === undefined ? undefined : p.premiumChangeOn || null,
    premium_change_amount: p.premiumChangeAmount,
    paid_before_amount: p.paidBeforeAmount,
    instalment_loan_id: p.instalmentLoanId === undefined ? undefined : p.instalmentLoanId || null,
    benefits: p.benefits === undefined ? undefined : cleanBenefits(p.benefits),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
}
