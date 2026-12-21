import type { SupabaseClient } from "@supabase/supabase-js";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/**
 * Cashback credited on a credit card statement (table card_cashback, migration 081).
 *
 * One amount per statement, tied to the statement it appeared on and dated on that
 * statement's close date. The bank's statement total already has it taken off, so it
 * never changes what is owed; it is tracked for totals and counted as "Cashback" income
 * in the month it was credited. amount 0 = "checked, none this month"; no row = not entered.
 */

export type CashbackRow = {
  creditCardId: string;
  cardStatementId: string;
  amount: number;
  creditedAt: string;
};

type CashbackDbRow = {
  credit_card_id: unknown;
  card_statement_id: unknown;
  amount: unknown;
  credited_at: unknown;
};

function mapRow(row: CashbackDbRow): CashbackRow {
  return {
    creditCardId: String(row.credit_card_id),
    cardStatementId: String(row.card_statement_id),
    amount: Number(row.amount ?? 0),
    creditedAt: String(row.credited_at ?? "").slice(0, 10),
  };
}

/** Cashback amount per statement id, for the statements given (missing = not entered). */
export async function loadCashbackByStatementIds(
  supabase: SupabaseClient,
  userId: string,
  statementIds: string[]
): Promise<Map<string, number>> {
  const ids = [...new Set(statementIds.filter((id) => !id.startsWith("pending:")))];
  const result = new Map<string, number>();
  if (ids.length === 0) return result;
  const { data, error } = await supabase
    .from("card_cashback")
    .select("credit_card_id, card_statement_id, amount, credited_at")
    .eq("user_id", userId)
    .in("card_statement_id", ids);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as CashbackDbRow[]) {
    const mapped = mapRow(row);
    result.set(mapped.cardStatementId, mapped.amount);
  }
  return result;
}

/** Every cashback row of the user, optionally limited to credited_at in [from, to]. */
export async function loadCashbackRows(
  supabase: SupabaseClient,
  userId: string,
  range?: { from: string; to: string }
): Promise<CashbackRow[]> {
  // Paged: PostgREST silently truncates at 1,000 rows (DATA-004).
  const rows = await fetchAllRows<CashbackDbRow>((from, to) => {
    let q = supabase
      .from("card_cashback")
      .select("credit_card_id, card_statement_id, amount, credited_at")
      .eq("user_id", userId);
    if (range) q = q.gte("credited_at", range.from).lte("credited_at", range.to);
    return q.order("credited_at").order("id").range(from, to);
  });
  return rows.map(mapRow);
}

/**
 * Save (or clear, with null) the cashback credited on a statement. Dated on the
 * statement's close date, which is when it shows up on the bank statement.
 */
export async function setStatementCashback(
  supabase: SupabaseClient,
  userId: string,
  statement: { id: string; creditCardId: string; statementCloseDate: string },
  amount: number | null
): Promise<void> {
  if (amount == null) {
    const { error } = await supabase
      .from("card_cashback")
      .delete()
      .eq("user_id", userId)
      .eq("card_statement_id", statement.id);
    if (error) throw new Error(error.message);
    console.info("[card-cashback] cleared", { statementId: statement.id });
    return;
  }
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Invalid cashback amount");
  }
  const { error } = await supabase.from("card_cashback").upsert(
    {
      user_id: userId,
      credit_card_id: statement.creditCardId,
      card_statement_id: statement.id,
      amount: roundMoney(amount),
      credited_at: statement.statementCloseDate,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "card_statement_id" }
  );
  if (error) throw new Error(error.message);
  console.info("[card-cashback] saved", { statementId: statement.id });
}

export type CardCashbackTotals = {
  creditCardId: string;
  cardName: string;
  lifetime: number;
  thisYear: number;
  last12Months: number;
  /** Statements with cashback entered (including $0 months). */
  statementsLogged: number;
  /** Statements logged as $0 (often a missed minimum spend). */
  zeroMonths: number;
  lastCreditedAt: string | null;
};

export type CashbackSummary = {
  cards: CardCashbackTotals[];
  /** Last 12 calendar months, oldest first, all cards together. */
  monthly: { ym: string; total: number }[];
  totals: { lifetime: number; thisYear: number; last12Months: number };
};

function addMonthsYm(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Per-card and monthly cashback totals. Pure. `today` is YYYY-MM-DD (SGT). */
export function summarizeCashback(
  rows: CashbackRow[],
  cards: { id: string; name: string }[],
  today: string
): CashbackSummary {
  const thisYm = today.slice(0, 7);
  const year = today.slice(0, 4);
  const firstYm = addMonthsYm(thisYm, -11);
  const months = Array.from({ length: 12 }, (_, i) => addMonthsYm(firstYm, i));
  const monthlyMap = new Map(months.map((ym) => [ym, 0]));
  const names = new Map(cards.map((c) => [c.id, c.name]));

  const byCard = new Map<string, CardCashbackTotals>();
  const ensure = (id: string) => {
    let t = byCard.get(id);
    if (!t) {
      t = {
        creditCardId: id,
        cardName: names.get(id) ?? "Card",
        lifetime: 0,
        thisYear: 0,
        last12Months: 0,
        statementsLogged: 0,
        zeroMonths: 0,
        lastCreditedAt: null,
      };
      byCard.set(id, t);
    }
    return t;
  };
  for (const c of cards) ensure(c.id);

  for (const row of rows) {
    const t = ensure(row.creditCardId);
    const ym = row.creditedAt.slice(0, 7);
    t.statementsLogged += 1;
    if (row.amount <= 0) t.zeroMonths += 1;
    t.lifetime += row.amount;
    if (row.creditedAt.slice(0, 4) === year) t.thisYear += row.amount;
    if (monthlyMap.has(ym)) {
      t.last12Months += row.amount;
      monthlyMap.set(ym, (monthlyMap.get(ym) ?? 0) + row.amount);
    }
    if (!t.lastCreditedAt || row.creditedAt > t.lastCreditedAt) t.lastCreditedAt = row.creditedAt;
  }

  const cardTotals = [...byCard.values()]
    .filter((t) => t.statementsLogged > 0)
    .map((t) => ({
      ...t,
      lifetime: roundMoney(t.lifetime),
      thisYear: roundMoney(t.thisYear),
      last12Months: roundMoney(t.last12Months),
    }))
    .sort((a, b) => b.lifetime - a.lifetime || a.cardName.localeCompare(b.cardName));

  return {
    cards: cardTotals,
    monthly: months.map((ym) => ({ ym, total: roundMoney(monthlyMap.get(ym) ?? 0) })),
    totals: {
      lifetime: roundMoney(cardTotals.reduce((s, t) => s + t.lifetime, 0)),
      thisYear: roundMoney(cardTotals.reduce((s, t) => s + t.thisYear, 0)),
      last12Months: roundMoney(cardTotals.reduce((s, t) => s + t.last12Months, 0)),
    },
  };
}
