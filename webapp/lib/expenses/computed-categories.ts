import type { Expense } from "@/lib/savings/types";
import {
  AUTO_BNPL_ID,
  AUTO_DEBT_ID,
  AUTO_ILP_ID,
  AUTO_INSURANCE_ID,
} from "@/lib/expenses/auto-category-ids";
import {
  COMPUTED_BNPL_LABEL,
  COMPUTED_DEBT_LABEL,
  COMPUTED_ILP_LABEL,
  COMPUTED_INSURANCE_LABEL,
} from "@/lib/finance/budget";
import type { BudgetImportRow, CategoryBudgetSummary } from "@/lib/expenses/budget-summary";

export type ComputedAllocations = {
  debt: number;
  insurance: number;
  ilp: number;
  /** Buy Now Pay Later instalments due this month (from the Recurring tab). Omitted → no BNPL line. */
  bnpl?: number;
};

type ComputedKind = "debt" | "insurance" | "ilp" | "bnpl";

const COMPUTED_META: Record<ComputedKind, { id: string; label: string }> = {
  debt: { id: AUTO_DEBT_ID, label: COMPUTED_DEBT_LABEL },
  insurance: { id: AUTO_INSURANCE_ID, label: COMPUTED_INSURANCE_LABEL },
  ilp: { id: AUTO_ILP_ID, label: COMPUTED_ILP_LABEL },
  bnpl: { id: AUTO_BNPL_ID, label: COMPUTED_BNPL_LABEL },
};

export function buildComputedCategories(
  expenses: Expense[],
  allocations: ComputedAllocations
): CategoryBudgetSummary[] {
  const kinds: ComputedKind[] = ["debt", "insurance", "ilp"];
  if (allocations.bnpl != null) kinds.push("bnpl");

  return kinds.map((kind) => {
    const meta = COMPUTED_META[kind];
    const allocated = allocations[kind] ?? 0;
    const matched = expenses.filter((e) => e.autoCategory === kind);
    const spent = matched.reduce((s, e) => s + e.amount, 0);
    return {
      budgetLineId: meta.id,
      category: meta.label,
      lineType: "auto",
      autoCategory: kind,
      allocated,
      spent,
      remaining: allocated - spent,
      expenses: matched.map((e) => ({ ...e, reimbursedAmount: 0 })),
      imports: [] as BudgetImportRow[],
    };
  });
}
