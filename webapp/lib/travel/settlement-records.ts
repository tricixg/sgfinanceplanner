import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Which deposits and expenses a travel settlement created, by id (DATA-09,
 * migration 102). Lets a delete in Transactions find its settlement even after
 * the trip or companion has been renamed.
 *
 * The record ids have no foreign key, so a link is still readable right after
 * its deposit or expense is deleted; unlinkSettlementRecord then removes it.
 */

export const SETTLEMENT_RECORDS_MIGRATION = "102_travel_settlement_records.sql";

const TABLE = "travel_settlement_records";

type DbError = { code?: string; message?: string };

/**
 * The table is missing until migration 102 runs. The app then keeps working
 * the old way (settlements found by note text) instead of refusing.
 */
function isMissingTable(error: DbError | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    (/travel_settlement_records/i.test(error.message ?? "") &&
      /does not exist|could not find/i.test(error.message ?? ""))
  );
}

function warnMissing(action: string): void {
  console.warn(`[travel-settlement-records] ${action} skipped: run ${SETTLEMENT_RECORDS_MIGRATION}`);
}

export type SettlementRecordRef =
  | { kind: "savings"; id: string }
  | { kind: "expense"; id: string };

function column(ref: SettlementRecordRef): "savings_transaction_id" | "expense_id" {
  return ref.kind === "savings" ? "savings_transaction_id" : "expense_id";
}

/** Record the deposits / expense a settlement created. Throws if it can't. */
export async function linkSettlementRecords(
  supabase: SupabaseClient,
  userId: string,
  settlementId: string,
  refs: SettlementRecordRef[]
): Promise<void> {
  if (refs.length === 0) return;
  const rows = refs.map((ref) => ({
    user_id: userId,
    settlement_id: settlementId,
    savings_transaction_id: ref.kind === "savings" ? ref.id : null,
    expense_id: ref.kind === "expense" ? ref.id : null,
  }));
  const { error } = await supabase.from(TABLE).insert(rows);
  if (isMissingTable(error)) return warnMissing("link");
  if (error) {
    throw new Error(`Failed to link settlement records (${SETTLEMENT_RECORDS_MIGRATION}): ${error.message}`);
  }
}

/** Settlement id a deposit or expense was created for, or null when it isn't linked. */
export async function findSettlementIdForRecord(
  supabase: SupabaseClient,
  userId: string,
  ref: SettlementRecordRef
): Promise<string | null> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("settlement_id")
    .eq("user_id", userId)
    .eq(column(ref), ref.id)
    .maybeSingle();
  if (isMissingTable(error)) {
    warnMissing("lookup");
    return null;
  }
  if (error) throw new Error(error.message);
  return data?.settlement_id ? String(data.settlement_id) : null;
}

/** Settlements (of those given) that have any linked record. */
export async function settlementIdsWithRecords(
  supabase: SupabaseClient,
  userId: string,
  settlementIds: string[]
): Promise<Set<string>> {
  if (settlementIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from(TABLE)
    .select("settlement_id")
    .eq("user_id", userId)
    .in("settlement_id", settlementIds);
  if (isMissingTable(error)) return new Set();
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => String(r.settlement_id)));
}

/** Remove the link for a deposit or expense that has been deleted. */
export async function unlinkSettlementRecord(
  supabase: SupabaseClient,
  userId: string,
  ref: SettlementRecordRef
): Promise<void> {
  const { error } = await supabase
    .from(TABLE)
    .delete()
    .eq("user_id", userId)
    .eq(column(ref), ref.id);
  if (isMissingTable(error)) return;
  if (error) throw new Error(error.message);
}
