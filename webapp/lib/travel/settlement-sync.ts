import type { SupabaseClient } from "@supabase/supabase-js";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { systemExpenseCategory } from "@/lib/budget/system-lines";
import { TRAVEL_CATEGORY } from "@/lib/travel/notes";
import { roundMoney } from "@/lib/travel/split";
import type { TravelSettlementDirection } from "@/lib/travel/types";
import {
  findSettlementIdForRecord,
  settlementIdsWithRecords,
  unlinkSettlementRecord,
  type SettlementRecordRef,
} from "@/lib/travel/settlement-records";

const AMOUNT_EPS = 0.005;

/**
 * Companion payments are kept on the trip as settlements and, separately, as
 * money in your accounts (a deposit for "they paid me", a Travel expense for
 * "I paid them"). When that money is deleted from transaction history, the
 * settlement has to shrink by the same amount, or the trip keeps saying the
 * companion paid and later payments are matched against money that is gone.
 *
 * The settlement is found through the id link recorded when the money was
 * created (migration 102), so renaming the trip or companion doesn't matter.
 * Older money with no link is still matched by the trip and companion names in
 * its note, but never to a settlement that has links of its own.
 */

export type SettlementNoteRef = {
  tripName: string;
  companionName: string | null;
  direction: TravelSettlementDirection;
};

/** Read trip / companion back out of a settlement deposit or repayment expense note. */
export function parseSettlementNote(note: string): SettlementNoteRef | null {
  const lump = /^lump reimbursement: (.+)$/.exec(note);
  if (lump) return { tripName: lump[1].trim(), companionName: null, direction: "received" };

  // "share reimbursement: <trip> — <companion> · <sub> <date>" (one per expense)
  // "share reimbursement: <trip> — <companion> (<n> expenses…)" (settlement note)
  const share = /^share reimbursement: (.+?) — (.+?)(?: · .*| \(.*\))?$/.exec(note);
  if (share) {
    return { tripName: share[1].trim(), companionName: share[2].trim(), direction: "received" };
  }

  const paid = /^paid back (.+?): (.+)$/.exec(note);
  if (paid) return { tripName: paid[2].trim(), companionName: paid[1].trim(), direction: "paid" };

  return null;
}

/** SGT calendar date of an ISO instant. */
export function sgtYmdOfIso(iso: string): string {
  return sgtTodayYmd(new Date(iso));
}

type SettlementRow = { id: string; amount: number; savingsTransactionId: string | null };

async function reduceSettlement(
  supabase: SupabaseClient,
  userId: string,
  row: SettlementRow,
  by: number,
  deletedSavingsTxnId: string | null
): Promise<void> {
  const left = roundMoney(row.amount - by);
  if (left <= AMOUNT_EPS) {
    const { error } = await supabase
      .from("travel_companion_settlements")
      .delete()
      .eq("id", row.id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    console.info("[travel-settlement-sync] settlement removed", { settlementId: row.id });
    return;
  }
  const patch: Record<string, unknown> = { amount: left, updated_at: new Date().toISOString() };
  if (deletedSavingsTxnId && row.savingsTransactionId === deletedSavingsTxnId) {
    patch.savings_transaction_id = null;
  }
  const { error } = await supabase
    .from("travel_companion_settlements")
    .update(patch)
    .eq("id", row.id)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  console.info("[travel-settlement-sync] settlement reduced", { settlementId: row.id, left });
}

function mapRow(r: Record<string, unknown>): SettlementRow {
  return {
    id: String(r.id),
    amount: Number(r.amount ?? 0),
    savingsTransactionId: r.savings_transaction_id ? String(r.savings_transaction_id) : null,
  };
}

/** Settlements of a trip (by name) on a date, optionally for one companion and account. */
async function findSettlementsByNote(
  supabase: SupabaseClient,
  userId: string,
  ref: SettlementNoteRef,
  settledAt: string,
  financialAccountIds: string[] | null
): Promise<SettlementRow[]> {
  const { data: trips, error: tripErr } = await supabase
    .from("travel_trips")
    .select("id")
    .eq("user_id", userId)
    .eq("name", ref.tripName);
  if (tripErr) throw new Error(tripErr.message);
  const tripIds = (trips ?? []).map((t) => String(t.id));
  if (tripIds.length === 0) return [];

  let companionIds: string[] | null = null;
  if (ref.companionName) {
    const { data: comps, error: compErr } = await supabase
      .from("travel_trip_companions")
      .select("id")
      .eq("user_id", userId)
      .in("trip_id", tripIds)
      .eq("name", ref.companionName);
    if (compErr) throw new Error(compErr.message);
    companionIds = (comps ?? []).map((c) => String(c.id));
    if (companionIds.length === 0) return [];
  }

  let q = supabase
    .from("travel_companion_settlements")
    .select("id, amount, savings_transaction_id")
    .eq("user_id", userId)
    .in("trip_id", tripIds)
    .eq("direction", ref.direction)
    .eq("settled_at", settledAt);
  if (companionIds) q = q.in("companion_id", companionIds);
  if (financialAccountIds) {
    q = financialAccountIds.length
      ? q.in("financial_account_id", financialAccountIds)
      : q.is("financial_account_id", null);
  }
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []).map((r) => mapRow(r));
  // A linked settlement's own money is linked too, so this money isn't its.
  const linked = await settlementIdsWithRecords(
    supabase,
    userId,
    rows.map((r) => r.id)
  );
  return rows.filter((r) => !linked.has(r.id));
}

/** The settlement this deposit / expense was created for, through its id link. */
async function findLinkedSettlement(
  supabase: SupabaseClient,
  userId: string,
  ref: SettlementRecordRef
): Promise<SettlementRow | null> {
  const settlementId = await findSettlementIdForRecord(supabase, userId, ref);
  if (!settlementId) return null;
  const { data, error } = await supabase
    .from("travel_companion_settlements")
    .select("id, amount, savings_transaction_id")
    .eq("user_id", userId)
    .eq("id", settlementId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapRow(data) : null;
}

/** Call after a savings deposit is deleted (pass the row as it was). */
export async function syncSettlementAfterDepositDelete(
  supabase: SupabaseClient,
  userId: string,
  txn: { id: string; kind: string; amount: number; note: string; occurredAt: string; accountId: string | null }
): Promise<void> {
  if (txn.kind !== "deposit") return;
  try {
    const amount = Math.abs(txn.amount);
    const ref: SettlementRecordRef = { kind: "savings", id: txn.id };
    const linked = await findLinkedSettlement(supabase, userId, ref);
    if (linked) {
      await reduceSettlement(supabase, userId, linked, amount, txn.id);
      await unlinkSettlementRecord(supabase, userId, ref);
      return;
    }

    const { data: direct, error } = await supabase
      .from("travel_companion_settlements")
      .select("id, amount, savings_transaction_id")
      .eq("user_id", userId)
      .eq("savings_transaction_id", txn.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (direct) {
      await reduceSettlement(supabase, userId, mapRow(direct), amount, txn.id);
      return;
    }

    const noteRef = parseSettlementNote(txn.note);
    if (!noteRef || noteRef.direction !== "received" || !txn.accountId) return;

    const { data: accounts, error: accErr } = await supabase
      .from("financial_accounts")
      .select("id")
      .eq("user_id", userId)
      .eq("savings_account_id", txn.accountId);
    if (accErr) throw new Error(accErr.message);
    const accountIds = (accounts ?? []).map((a) => String(a.id));
    if (accountIds.length === 0) return;

    const rows = await findSettlementsByNote(
      supabase,
      userId,
      noteRef,
      sgtYmdOfIso(txn.occurredAt),
      accountIds
    );
    const match = rows.find((r) => r.amount >= amount - AMOUNT_EPS) ?? rows[0];
    if (match) await reduceSettlement(supabase, userId, match, amount, txn.id);
  } catch (err) {
    // Never block the delete itself; the trip balance can be fixed by hand.
    console.error("[travel-settlement-sync] deposit delete sync failed", {
      transactionId: txn.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Call after an expense is deleted (pass the row as it was). */
export async function syncSettlementAfterExpenseDelete(
  supabase: SupabaseClient,
  userId: string,
  expense: {
    id: string;
    amount: number;
    category: string;
    note: string;
    spentAt: string;
    financialAccountId: string | null;
  }
): Promise<void> {
  try {
    const ref: SettlementRecordRef = { kind: "expense", id: expense.id };
    const linked = await findLinkedSettlement(supabase, userId, ref);
    if (linked) {
      await reduceSettlement(supabase, userId, linked, expense.amount, null);
      await unlinkSettlementRecord(supabase, userId, ref);
      return;
    }

    if (expense.category !== TRAVEL_CATEGORY) {
      // The category may have been renamed.
      const travel = await systemExpenseCategory(supabase, userId, "travel");
      if (expense.category !== travel.category) return;
    }
    const noteRef = parseSettlementNote(expense.note ?? "");
    if (!noteRef || noteRef.direction !== "paid") return;
    const rows = await findSettlementsByNote(
      supabase,
      userId,
      noteRef,
      expense.spentAt.slice(0, 10),
      expense.financialAccountId ? [expense.financialAccountId] : []
    );
    const match = rows.find((r) => r.amount >= expense.amount - AMOUNT_EPS) ?? rows[0];
    if (match) await reduceSettlement(supabase, userId, match, expense.amount, null);
  } catch (err) {
    console.error("[travel-settlement-sync] expense delete sync failed", {
      expenseId: expense.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
