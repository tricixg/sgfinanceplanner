import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  FeeCard,
  FeeOutcome,
  FeeRecord,
  FeeResult,
  FeeSettings,
  WaiverMethod,
} from "@/lib/cards/annual-fee";
import { getCatalogEntry } from "@/lib/cards/sg-card-catalog";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/**
 * Annual fee settings (on credit_cards) and yearly results (card_annual_fees), migration 112.
 * Kept out of the whole-list card save (saveCreditCards), so saving cards never touches them.
 */

type Row = Record<string, unknown>;

const numOrNull = (v: unknown) => (v == null ? null : Number(v));
const strOrNull = (v: unknown) => (v == null ? null : String(v));

function mapRecord(row: Row): FeeRecord {
  return {
    cycleNo: Number(row.cycle_no),
    status: strOrNull(row.status) as FeeOutcome | null,
    amount: numOrNull(row.amount),
    waiverMethod: strOrNull(row.waiver_method) as WaiverMethod | null,
    note: String(row.note ?? ""),
    headsUpSentAt: strOrNull(row.heads_up_sent_at),
    checkSentAt: strOrNull(row.check_sent_at),
  };
}

function mapFeeCard(row: Row, records: FeeRecord[]): FeeCard {
  const catalog = row.catalog_id ? getCatalogEntry(String(row.catalog_id)) : undefined;
  const catalogFee = catalog?.annualFee?.amount ?? null;
  return {
    id: String(row.id),
    name: String(row.name ?? "") || "Card",
    hidden: row.hidden === true,
    statementDay: Number(row.statement_day ?? 1),
    // A card the catalog lists as free needs no setting up.
    annualFee: numOrNull(row.annual_fee) ?? (catalogFee === 0 ? 0 : null),
    approvedOn: row.approved_on ? String(row.approved_on).slice(0, 10) : null,
    estimated: row.annual_fee_date_estimated === true,
    catalogFee,
    waiverNote: catalog?.annualFee?.waiver ?? null,
    records,
  };
}

/** Fee cards by user. `userId` null = every user (service role only; for the daily job). */
export async function loadFeeCardsByUser(
  supabase: SupabaseClient,
  userId: string | null
): Promise<Map<string, FeeCard[]>> {
  const [cardRows, feeRows] = await Promise.all([
    fetchAllRows<Row>((from, to) => {
      let q = supabase
        .from("credit_cards")
        .select(
          "id, user_id, name, hidden, statement_day, catalog_id, annual_fee, approved_on, annual_fee_date_estimated"
        );
      if (userId) q = q.eq("user_id", userId);
      return q.order("sort_order").order("id").range(from, to);
    }),
    fetchAllRows<Row>((from, to) => {
      let q = supabase.from("card_annual_fees").select("*");
      if (userId) q = q.eq("user_id", userId);
      return q.order("cycle_no").order("id").range(from, to);
    }),
  ]);
  const recordsByCard = new Map<string, FeeRecord[]>();
  for (const row of feeRows) {
    const key = String(row.credit_card_id);
    recordsByCard.set(key, [...(recordsByCard.get(key) ?? []), mapRecord(row)]);
  }
  const byUser = new Map<string, FeeCard[]>();
  for (const row of cardRows) {
    const owner = String(row.user_id);
    const card = mapFeeCard(row, recordsByCard.get(String(row.id)) ?? []);
    byUser.set(owner, [...(byUser.get(owner) ?? []), card]);
  }
  return byUser;
}

/** Returns false when the card isn't the user's. */
export async function saveFeeSettings(
  supabase: SupabaseClient,
  userId: string,
  cardId: string,
  s: FeeSettings
): Promise<boolean> {
  const { data, error } = await supabase
    .from("credit_cards")
    .update({
      annual_fee: s.annualFee,
      approved_on: s.approvedOn,
      annual_fee_date_estimated: s.estimated,
      updated_at: new Date().toISOString(),
    })
    .eq("id", cardId)
    .eq("user_id", userId)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** Saves (or, with status null, clears) one year's result. Returns false when the card isn't the user's. */
export async function saveFeeResult(
  supabase: SupabaseClient,
  userId: string,
  cardId: string,
  r: FeeResult
): Promise<boolean> {
  const { data: card, error: cardErr } = await supabase
    .from("credit_cards")
    .select("id")
    .eq("id", cardId)
    .eq("user_id", userId)
    .maybeSingle();
  if (cardErr) throw new Error(cardErr.message);
  if (!card) return false;
  // Leaves the reminder columns alone, so clearing a result doesn't send them again.
  const { error } = await supabase.from("card_annual_fees").upsert(
    {
      user_id: userId,
      credit_card_id: cardId,
      cycle_no: r.cycleNo,
      status: r.status,
      amount: r.amount,
      waiver_method: r.waiverMethod,
      note: r.note,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "credit_card_id,cycle_no" }
  );
  if (error) throw new Error(error.message);
  return true;
}
