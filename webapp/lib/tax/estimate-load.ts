import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { roundCents } from "@/lib/tax/calc";
import type { EstimateCategory } from "@/lib/tax/estimate";

/**
 * Each income category with its deposits in calendar `year`. Deposits linked to an
 * expense (reimbursements) are left out: they return money spent, they aren't income.
 */
export async function loadEstimateCategories(
  supabase: SupabaseClient,
  userId: string,
  year: number
): Promise<EstimateCategory[]> {
  const { data: cats, error } = await supabase
    .from("income_categories")
    .select("id, name, slug, taxable, sort_order")
    .eq("user_id", userId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);

  // Paged: PostgREST silently truncates at 1,000 rows (DATA-004).
  const rows = await fetchAllRows<{
    amount: unknown;
    occurred_at: unknown;
    income_category_id: unknown;
    source_record_id: unknown;
  }>((rFrom, rTo) =>
    supabase
      .from("savings_transactions")
      .select("amount, occurred_at, income_category_id, source_record_id")
      .eq("user_id", userId)
      .eq("kind", "deposit")
      .not("income_category_id", "is", null)
      .gte("occurred_at", `${year}-01-01T00:00:00`)
      .lte("occurred_at", `${year}-12-31T23:59:59`)
      .order("occurred_at")
      .order("id")
      .range(rFrom, rTo)
  );

  const totals = new Map<string, number>();
  const months = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.source_record_id != null) continue;
    const amt = Number(r.amount ?? 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const id = String(r.income_category_id);
    totals.set(id, (totals.get(id) ?? 0) + amt);
    const set = months.get(id) ?? new Set<string>();
    set.add(String(r.occurred_at).slice(0, 7));
    months.set(id, set);
  }

  return (cats ?? []).map((c) => ({
    id: String(c.id),
    name: String(c.name ?? "").trim() || "Category",
    slug: String(c.slug ?? ""),
    taxable: c.taxable === true,
    total: roundCents(totals.get(String(c.id)) ?? 0),
    months: [...(months.get(String(c.id)) ?? [])].sort(),
  }));
}

export async function setIncomeCategoryTaxable(
  supabase: SupabaseClient,
  userId: string,
  categoryId: string,
  taxable: boolean
): Promise<void> {
  const { data, error } = await supabase
    .from("income_categories")
    .update({ taxable, updated_at: new Date().toISOString() })
    .eq("id", categoryId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Income category not found");
  console.info("[lib/tax] income category taxable", { userId, categoryId, taxable });
}
