import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { loadCashbackRows } from "@/lib/credit-cards/cashback";
import { CASHBACK_INCOME_SLUG } from "@/lib/income/types";
import { sgtDayStartIso, sgtNextDayStartIso, sgtYmOfStored } from "@/lib/time/sgt";

function addMonthsYm(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function addAdditiveRowsToMonths(
  result: Record<string, number>,
  rows: Array<{
    occurred_at?: unknown;
    amount?: unknown;
    source_record_id?: unknown;
    income_category_id?: unknown;
  }>,
  excludeReimbursements = false
): Record<string, number> {
  for (const row of rows) {
    // Reimbursement-linked deposits (source_record_id set) return money for an expense
    // this model's flat budget allocation never subtracted as an outflow — counting them
    // as additive income would double it. A deposit is a reimbursement purely because it's
    // linked to a specific expense/transaction, regardless of its category.
    if (excludeReimbursements && row.source_record_id != null) continue;
    // Bucket by the Singapore month (FIN-04): a deposit at 07:00 SGT on the
    // 1st is stored as 23:00 UTC the day before and must not slip a month back.
    const ym = sgtYmOfStored(String(row.occurred_at ?? ""));
    if (ym == null || !(ym in result)) continue;
    const amt = Number(row.amount ?? 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    result[ym] += amt;
  }
  return result;
}

async function loadIncomeByYmForFlag(
  supabase: SupabaseClient,
  userId: string,
  startYm: string,
  count: number,
  flagColumn: "counts_as_additive" | "counts_in_baseline"
): Promise<Record<string, number>> {
  const endYm = addMonthsYm(startYm, count - 1);
  const from = `${startYm}-01`;
  const [ey, em] = endYm.split("-").map(Number);
  const lastDay = new Date(ey, em, 0).getDate();
  const to = `${endYm}-${String(lastDay).padStart(2, "0")}`;

  const { data: categories, error: catErr } = await supabase
    .from("income_categories")
    .select("id, slug")
    .eq("user_id", userId)
    .eq(flagColumn, true);

  if (catErr) throw new Error(catErr.message);

  const categoryIds = (categories ?? []).map((c) => String(c.id));
  const result: Record<string, number> = {};

  for (let i = 0; i < count; i++) {
    result[addMonthsYm(startYm, i)] = 0;
  }

  if (!categoryIds.length) {
    console.info("[income] no categories for flag", { userId, flagColumn });
    return result;
  }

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
      .in("income_category_id", categoryIds)
      .gte("occurred_at", sgtDayStartIso(from))
      .lt("occurred_at", sgtNextDayStartIso(to))
      .order("occurred_at")
      .order("id")
      .range(rFrom, rTo)
  );

  addAdditiveRowsToMonths(result, rows, flagColumn === "counts_as_additive");

  // Card cashback isn't a cash deposit (the bank takes it off the statement), but it
  // counts as income in the "Cashback" category in the month it was credited.
  if ((categories ?? []).some((c) => c.slug === CASHBACK_INCOME_SLUG)) {
    const cashback = await loadCashbackRows(supabase, userId, { from, to });
    addAdditiveRowsToMonths(
      result,
      cashback.map((r) => ({ occurred_at: r.creditedAt, amount: r.amount })),
      false
    );
  }

  console.info("[income] deposits by month", { userId, startYm, count, flagColumn, result });
  return result;
}

export async function loadAdditiveIncomeByYm(
  supabase: SupabaseClient,
  userId: string,
  startYm: string,
  count: number
): Promise<Record<string, number>> {
  return loadIncomeByYmForFlag(supabase, userId, startYm, count, "counts_as_additive");
}

/** Actual baseline-category deposits by month — used to replace the projected baseline for past and current months. */
export async function loadBaselineActualIncomeByYm(
  supabase: SupabaseClient,
  userId: string,
  startYm: string,
  count: number
): Promise<Record<string, number>> {
  return loadIncomeByYmForFlag(supabase, userId, startYm, count, "counts_in_baseline");
}
