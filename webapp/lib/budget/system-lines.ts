import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isExpenseBudgetType,
  mapDbBudgetLine,
  normalizeCategoryKey,
  type BudgetLineRow,
} from "@/lib/expenses/budget-match";
import type { BudgetItem, BudgetSystemKey } from "@/lib/types";

/**
 * Budget categories the app files spending under by itself. The key stays on the line when the
 * user renames it (`budget_lines.system_key`); the name is only what a new line starts with.
 */
export const SYSTEM_LINE_NAMES: Record<BudgetSystemKey, string> = {
  travel: "Travel",
  tax_misc: "Tax & Misc Fees",
};

/** The key a spending line of this name should take, if it is one of the app's own. */
export function systemKeyForName(name: string, type: BudgetItem["type"]): BudgetSystemKey | null {
  if (!isExpenseBudgetType(type)) return null;
  const key = normalizeCategoryKey(name);
  const hit = (Object.keys(SYSTEM_LINE_NAMES) as BudgetSystemKey[]).find(
    (k) => normalizeCategoryKey(SYSTEM_LINE_NAMES[k]) === key
  );
  return hit ?? null;
}

/** The line holding `key`; without one, a spending line with its original name. */
export function findSystemLine(lines: BudgetLineRow[], key: BudgetSystemKey): BudgetLineRow | undefined {
  const usable = lines.filter((l) => isExpenseBudgetType(l.lineType));
  return (
    usable.find((l) => l.systemKey === key) ??
    usable.find((l) => systemKeyForName(l.category, l.lineType) === key)
  );
}

/** Category columns for an expense filed under `key`: the line's current name, linked to it. */
export async function systemExpenseCategory(
  supabase: SupabaseClient,
  userId: string,
  key: BudgetSystemKey
): Promise<{ category: string; budget_line_id: string | null }> {
  const { data, error } = await supabase.from("budget_lines").select("*").eq("user_id", userId);
  if (error) throw new Error(error.message);
  const line = findSystemLine((data ?? []).map((r) => mapDbBudgetLine(r)), key);
  return line
    ? { category: line.category, budget_line_id: line.id }
    : { category: SYSTEM_LINE_NAMES[key], budget_line_id: null };
}
