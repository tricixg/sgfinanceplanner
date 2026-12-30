import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { sgtSpentAtToIso } from "@/lib/time/sgt";
import { AUTO_REIMBURSEMENT_NOTE_PREFIX } from "@/lib/transactions/reimbursement-note";
import type { ReimbursementHistoryItem, TransactionRecordType } from "@/lib/transactions/types";

type Row = Record<string, unknown>;

const distinct = (rows: Row[], col: string) => [
  ...new Set(rows.map((r) => r[col]).filter(Boolean).map(String)),
];

/** Notes the app wrote only repeat the transaction being viewed; keep the ones a person or a trip settlement gave. */
function customNote(note: unknown): string {
  const text = String(note ?? "").trim();
  return text.startsWith(AUTO_REIMBURSEMENT_NOTE_PREFIX) ? "" : text;
}

/**
 * Reimbursements recorded against one transaction, newest first. Selects the
 * same rows loadReimbursementTotals adds up, so the list sums to that total.
 */
export async function loadReimbursementHistory(
  supabase: SupabaseClient,
  userId: string,
  recordType: TransactionRecordType,
  sourceId: string
): Promise<ReimbursementHistoryItem[]> {
  const [deposits, cardCredits] = await Promise.all([
    fetchAllRows<Row>((from, to) =>
      supabase
        .from("savings_transactions")
        .select("id, amount, occurred_at, note, account_id, income_category_id")
        .eq("user_id", userId)
        .eq("kind", "deposit")
        .eq("source_record_type", recordType)
        .eq("source_record_id", sourceId)
        .order("occurred_at")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<Row>((from, to) =>
      supabase
        .from("budget_transactions")
        .select("id, amount, spent_at, spent_time, note, category, ledger, financial_account_id")
        .eq("user_id", userId)
        .eq("transaction_type", "income")
        .eq("source_record_type", recordType)
        .eq("source_record_id", sourceId)
        .order("spent_at")
        .order("id")
        .range(from, to)
    ),
  ]);
  if (deposits.length === 0 && cardCredits.length === 0) return [];

  const lookup = async (table: string, columns: string, col: string, ids: string[]): Promise<Row[]> => {
    if (ids.length === 0) return [];
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq("user_id", userId)
      .in(col, ids);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as Row[];
  };

  const ledgerIds = [...deposits, ...cardCredits].map((r) => String(r.id));
  const [cashAccounts, cardAccounts, categories, claims, credits] = await Promise.all([
    lookup("financial_accounts", "savings_account_id, name", "savings_account_id", distinct(deposits, "account_id")),
    lookup("financial_accounts", "id, name", "id", distinct(cardCredits, "financial_account_id")),
    lookup("income_categories", "id, name", "id", distinct(deposits, "income_category_id")),
    lookup("benefit_claims", "source_record_id, benefit_id", "source_record_id", ledgerIds),
    lookup("card_statement_credits", "source_record_id", "source_record_id", ledgerIds),
  ]);
  const benefits = await lookup("benefits", "id, name", "id", distinct(claims, "benefit_id"));

  const names = (rows: Row[], key: string) =>
    new Map(rows.map((r) => [String(r[key]), String(r.name ?? "")]));
  const cashName = names(cashAccounts, "savings_account_id");
  const cardName = names(cardAccounts, "id");
  const categoryName = names(categories, "id");
  const benefitName = names(benefits, "id");
  const benefitByLedgerId = new Map(
    claims.map((c) => [String(c.source_record_id), benefitName.get(String(c.benefit_id)) || null])
  );
  const creditedIds = new Set(credits.map((c) => String(c.source_record_id)));

  const shared = (r: Row) => ({
    id: String(r.id),
    amount: Math.abs(Number(r.amount ?? 0)),
    note: customNote(r.note),
    benefitName: benefitByLedgerId.get(String(r.id)) ?? null,
    appliedToStatement: creditedIds.has(String(r.id)),
  });

  return [
    ...deposits.map((r) => ({
      ...shared(r),
      recordType: "savings" as const,
      occurredAt: new Date(String(r.occurred_at)).toISOString(),
      accountName: cashName.get(String(r.account_id)) || null,
      category: categoryName.get(String(r.income_category_id)) || null,
    })),
    ...cardCredits.map((r) => ({
      ...shared(r),
      recordType: "budget" as const,
      occurredAt: new Date(
        sgtSpentAtToIso(String(r.spent_at), String(r.spent_time ?? "00:00:00"))
      ).toISOString(),
      accountName: cardName.get(String(r.financial_account_id)) || String(r.ledger ?? "") || null,
      category: String(r.category ?? "") || null,
    })),
  ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}
