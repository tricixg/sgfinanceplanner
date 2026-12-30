import type { SupabaseClient } from "@supabase/supabase-js";
import { currentCategoryLabel } from "@/lib/finance/insurance";
import { findIncomeCategoryByName, loadIncomeCategories } from "@/lib/income/load";
import { listAllTransactions } from "@/lib/savings/ledger";
import {
  EXCLUDED_FROM_BUDGET_LABEL,
  UNCATEGORIZED_CATEGORY_FILTER,
} from "@/lib/transactions/types";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export type ResolvedSavingsCategoryFilter = {
  /** True when this category can never match a savings row — skip fetching that source. */
  skip: boolean;
  incomeCategoryId?: string;
  categoryBlank?: boolean;
  excludeFromBudget?: boolean;
};

/** Translate a chosen category filter value into savings_transactions query conditions. */
export async function resolveSavingsCategoryFilter(
  supabase: SupabaseClient,
  userId: string,
  category?: string
): Promise<ResolvedSavingsCategoryFilter> {
  if (!category) return { skip: false };
  if (category === UNCATEGORIZED_CATEGORY_FILTER) {
    return { skip: false, categoryBlank: true };
  }
  if (category === EXCLUDED_FROM_BUDGET_LABEL) {
    return { skip: false, excludeFromBudget: true };
  }
  const match = await findIncomeCategoryByName(supabase, userId, category);
  return match ? { skip: false, incomeCategoryId: match.id } : { skip: true };
}

/** Distinct category values usable to filter the unified transaction list, sorted A-Z. */
export async function loadDistinctTransactionCategories(
  supabase: SupabaseClient,
  userId: string
): Promise<string[]> {
  // Paged: past 1,000 rows a bare select would leave categories out (DATA-06).
  const [expenseRows, budgetRows, incomeCategories, excludedCheck] = await Promise.all([
    fetchAllRows<{ category: unknown }>((from, to) =>
      supabase
        .from("expenses")
        .select("category")
        .eq("user_id", userId)
        .neq("category", "")
        .order("spent_at")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<{ category: unknown }>((from, to) =>
      supabase
        .from("budget_transactions")
        .select("category")
        .eq("user_id", userId)
        .is("expense_id", null)
        .neq("category", "")
        .order("spent_at")
        .order("id")
        .range(from, to)
    ),
    loadIncomeCategories(supabase, userId),
    listAllTransactions(supabase, { userId, excludeFromBudget: true, limit: 1, offset: 0 }),
  ]);

  const categories = new Set<string>();
  for (const row of expenseRows) {
    // Same name the list shows, so payments saved under an old label aren't a second option.
    const value = currentCategoryLabel(String(row.category ?? "").trim());
    if (value) categories.add(value);
  }
  for (const row of budgetRows) {
    const value = String(row.category ?? "").trim();
    if (value) categories.add(value);
  }
  for (const c of incomeCategories) {
    const value = c.name.trim();
    if (value) categories.add(value);
  }
  if (excludedCheck.total > 0) categories.add(EXCLUDED_FROM_BUDGET_LABEL);

  return [...categories].sort((a, b) => a.localeCompare(b));
}
