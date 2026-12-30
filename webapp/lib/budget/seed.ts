import type { SupabaseClient } from "@supabase/supabase-js";
import type { BudgetData } from "@/lib/budget/load";
import { normalizeCategoryKey } from "@/lib/expenses/budget-match";
import { defaultBudgetTemplate } from "@/lib/finance/budget";
import { undoWrite } from "@/lib/supabase/check-write";

/**
 * Gives a user who has never saved a budget the default categories at $0 in month `ym`.
 *
 * Runs once per user: the month row it writes is what marks the budget as set up, so
 * categories the user removes later stay removed. That row's primary key also makes two
 * tabs loading for the first time safe: only the one that inserts it adds the lines.
 *
 * Returns true when it wrote anything, so the caller should reload.
 */
export async function seedDefaultBudget(
  supabase: SupabaseClient,
  userId: string,
  ym: string,
  { catalog, months }: Pick<BudgetData, "catalog" | "months">
): Promise<boolean> {
  if (Object.keys(months).length) return false;

  const { data: claimed, error: monthErr } = await supabase
    .from("budget_months")
    .upsert({ user_id: userId, month: ym }, { onConflict: "user_id,month", ignoreDuplicates: true })
    .select("month");
  if (monthErr) throw new Error(monthErr.message);
  // Another request is seeding, or already has.
  if (!claimed?.length) return true;

  const addedIds: string[] = [];
  try {
    // Lines can exist without a month (opening Travel adds one); keep them.
    const existing = catalog.filter((c) => c.lineType !== "save");
    const have = new Set(existing.map((c) => normalizeCategoryKey(c.category)));
    const missing = defaultBudgetTemplate().filter(
      (b) =>
        !have.has(normalizeCategoryKey(b.cat)) &&
        !(b.systemKey && existing.some((c) => c.systemKey === b.systemKey))
    );
    const lineIds = existing.map((c) => c.id);
    if (missing.length) {
      const { data, error } = await supabase
        .from("budget_lines")
        .insert(
          missing.map((b, i) => ({
            user_id: userId,
            category: b.cat,
            line_type: b.type,
            sort_order: existing.length + i,
            system_key: b.systemKey ?? null,
          }))
        )
        .select("id, sort_order");
      if (error) throw new Error(error.message);
      const added = [...(data ?? [])].sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
      addedIds.push(...added.map((r) => String(r.id)));
      lineIds.push(...addedIds);
    }
    const { error } = await supabase.from("budget_line_months").insert(
      lineIds.map((id, i) => ({
        user_id: userId,
        budget_line_id: id,
        month: ym,
        amount: 0,
        sort_order: i,
      }))
    );
    if (error) throw new Error(error.message);
  } catch (e) {
    // Leave nothing behind, so the next load tries again.
    if (addedIds.length) {
      await undoWrite(
        "budget",
        supabase.from("budget_lines").delete().eq("user_id", userId).in("id", addedIds),
        { userId }
      );
    }
    await undoWrite(
      "budget",
      supabase.from("budget_months").delete().eq("user_id", userId).eq("month", ym),
      { userId }
    );
    throw e;
  }
  console.info("[budget] seeded default categories", { userId, ym, count: addedIds.length });
  return true;
}
