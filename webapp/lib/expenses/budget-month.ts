import type { SupabaseClient } from "@supabase/supabase-js";
import { addMonthsYm } from "@/lib/finance/calendar";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

type Dated = { spentAt: string; budgetMonth?: string | null };

/** The month after the one a "YYYY-MM-DD" date falls in. */
export function nextBudgetMonth(spentAt: string): string {
  return addMonthsYm(spentAt.slice(0, 7), 1);
}

/** True when the expense was moved to next month's budget. */
export function isMovedToNextMonth(e: Dated): boolean {
  return e.budgetMonth != null && e.budgetMonth === nextBudgetMonth(e.spentAt);
}

/**
 * The month whose budget an expense uses up: the month it was spent, or the next one if moved.
 * A stored month that isn't the next one (the date was edited since) is ignored.
 */
export function effectiveBudgetMonth(e: Dated): string {
  return isMovedToNextMonth(e) ? nextBudgetMonth(e.spentAt) : e.spentAt.slice(0, 7);
}

/** Recurring, loan, insurance and tax payments belong to their own month's schedule. */
export function canMoveToNextMonth(e: {
  autoCategory: string | null;
  taxInstalmentId?: string | null;
}): boolean {
  return !e.autoCategory && !e.taxInstalmentId;
}

/**
 * Raw `expenses` rows a month's budget needs: everything spent in it, including items moved out
 * to the next month (still listed), plus items moved in from the month before.
 */
export async function loadExpenseRowsForBudgetMonth(
  supabase: SupabaseClient,
  userId: string,
  ym: string
): Promise<Record<string, unknown>[]> {
  const [y, m] = ym.split("-").map(Number);
  const to = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
  // Paged: PostgREST silently truncates at 1,000 rows (DATA-004).
  const rows = await fetchAllRows<Record<string, unknown>>((rFrom, rTo) =>
    supabase
      .from("expenses")
      .select("*")
      .eq("user_id", userId)
      .gte("spent_at", `${addMonthsYm(ym, -1)}-01`)
      .lte("spent_at", to)
      .order("spent_at", { ascending: false })
      .order("id", { ascending: false })
      .range(rFrom, rTo)
  );
  return rows.filter((r) => {
    const spentAt = String(r.spent_at);
    const budgetMonth = r.budget_month ? String(r.budget_month) : null;
    return spentAt.slice(0, 7) === ym || effectiveBudgetMonth({ spentAt, budgetMonth }) === ym;
  });
}
