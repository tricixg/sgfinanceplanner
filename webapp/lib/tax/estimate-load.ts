import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { roundCents } from "@/lib/tax/calc";
import { sgtDayStartIso, sgtNextDayStartIso, sgtYmOfStored } from "@/lib/time/sgt";
import type { EstimateCategory, EstimateExtra } from "@/lib/tax/estimate";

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
      // Singapore calendar year (FIN-04): a deposit at 07:00 SGT on 1 January
      // is 23:00 UTC on 31 December and belongs to the new year of assessment.
      .gte("occurred_at", sgtDayStartIso(`${year}-01-01`))
      .lt("occurred_at", sgtNextDayStartIso(`${year}-12-31`))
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
    const ym = sgtYmOfStored(String(r.occurred_at ?? ""));
    if (ym != null) set.add(ym);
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

/** Income for `year` that isn't recorded as deposits (e.g. from payslips). */
export async function loadEstimateExtras(
  supabase: SupabaseClient,
  userId: string,
  year: number
): Promise<EstimateExtra[]> {
  const { data, error } = await supabase
    .from("tax_income_extras")
    .select("label, gross_amount, employee_cpf, sort_order")
    .eq("user_id", userId)
    .eq("income_year", year)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    label: String(r.label ?? ""),
    gross: roundCents(Number(r.gross_amount ?? 0)),
    employeeCpf: roundCents(Number(r.employee_cpf ?? 0)),
  }));
}

/** Parse `{ year, extras }` for saving; returns a message string when invalid. */
export function parseEstimateExtras(raw: unknown): EstimateExtra[] | string {
  if (!Array.isArray(raw) || raw.length > 50) return "Invalid body";
  const out: EstimateExtra[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") return "Invalid body";
    const o = x as Record<string, unknown>;
    const gross = Number(o.gross ?? 0);
    const cpf = Number(o.employeeCpf ?? 0);
    if (!Number.isFinite(gross) || !Number.isFinite(cpf)) return "Invalid body";
    if (gross < 0 || cpf < 0) return "Amounts can't be negative";
    const label = typeof o.label === "string" ? o.label.trim().slice(0, 120) : "";
    if (gross === 0 && cpf === 0 && !label) continue;
    out.push({ label, gross: roundCents(gross), employeeCpf: roundCents(cpf) });
  }
  return out;
}

/** Replace the year's extra income lines. */
export async function saveEstimateExtras(
  supabase: SupabaseClient,
  userId: string,
  year: number,
  extras: EstimateExtra[]
): Promise<void> {
  const { error: delErr } = await supabase
    .from("tax_income_extras")
    .delete()
    .eq("user_id", userId)
    .eq("income_year", year);
  if (delErr) throw new Error(delErr.message);
  if (extras.length) {
    const { error } = await supabase.from("tax_income_extras").insert(
      extras.map((x, i) => ({
        user_id: userId,
        income_year: year,
        label: x.label,
        gross_amount: x.gross,
        employee_cpf: x.employeeCpf,
        sort_order: i,
      }))
    );
    if (error) throw new Error(error.message);
  }
  console.info("[lib/tax] estimate extras saved", { userId, year, lines: extras.length });
}
