import type { SupabaseClient } from "@supabase/supabase-js";
import { mapPokerSession } from "@/lib/poker/db-mappers";
import { verifyPokerGame } from "@/lib/poker/games";
import { createPokerLedger, resyncPokerLedger } from "@/lib/poker/ledger-sync";
import { upsertPokerLocation } from "@/lib/poker/locations";
import {
  parsePokerSessionBody,
  pokerSessionRowFromParsed,
  type PokerSessionBody,
} from "@/lib/poker/session-input";
import { resolveSessionFx } from "@/lib/poker/resolve-fx";

export type { PokerSessionBody } from "@/lib/poker/session-input";
import type { PokerSession } from "@/lib/poker/types";
import { pokerProfitSgd } from "@/lib/fx/convert";
import { deleteSavingsTransaction } from "@/lib/savings/ledger";
import { undoWrite } from "@/lib/supabase/check-write";

/** Removes a ledger entry whose session link couldn't be saved. Logs, never throws. */
async function undoPokerLedgerEntry(
  supabase: SupabaseClient,
  userId: string,
  txId: string,
  sessionId: string
): Promise<void> {
  try {
    await deleteSavingsTransaction(supabase, userId, txId);
  } catch (e) {
    console.error("[poker] ledger undo failed", {
      sessionId,
      txId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

export async function insertPokerSession(
  supabase: SupabaseClient,
  userId: string,
  body: PokerSessionBody
): Promise<{ session: PokerSession } | { error: string }> {
  const parsed = parsePokerSessionBody(body);
  if (!parsed.ok) return { error: parsed.error };

  const fxResolved = await resolveSessionFx(body, parsed.data.playedAt);
  if (!fxResolved.ok) return { error: fxResolved.error };

  const data = { ...parsed.data, ...fxResolved.fx };
  if (data.sessionType === "cash_game") {
    const ok = await verifyPokerGame(supabase, userId, data.gameId!);
    if (!ok) return { error: "Invalid game" };
  }

  let isOnline = false;
  if (data.location) {
    const locationRecord = await upsertPokerLocation(supabase, userId, data.location);
    isOnline = locationRecord.isOnline;
  }

  const { data: row, error } = await supabase
    .from("poker_sessions")
    .insert({
      user_id: userId,
      ...pokerSessionRowFromParsed(data),
      is_online: isOnline,
    })
    .select("*, poker_games(*)")
    .single();

  if (error) {
    console.error("[poker] insert failed", error.message);
    return { error: error.message };
  }

  let session = mapPokerSession(row);
  const profit = pokerProfitSgd(session);

  if (profit !== 0) {
    let txId: string | null = null;
    try {
      txId = await createPokerLedger(supabase, userId, session);
      if (txId) {
        const { data: updated, error: linkErr } = await supabase
          .from("poker_sessions")
          .update({ savings_transaction_id: txId })
          .eq("id", session.id)
          .eq("user_id", userId)
          .select("*, poker_games(*)")
          .single();
        if (linkErr) throw new Error(linkErr.message);
        if (updated) session = mapPokerSession(updated);
      }
    } catch (ledgerErr) {
      // Undo the ledger entry too, or the balance would keep a change that no
      // session points to.
      if (txId) await undoPokerLedgerEntry(supabase, userId, txId, session.id);
      await undoWrite(
        "poker",
        supabase.from("poker_sessions").delete().eq("id", session.id).eq("user_id", userId),
        { sessionId: session.id }
      );
      const msg = ledgerErr instanceof Error ? ledgerErr.message : "Ledger sync failed";
      console.error("[poker] insert ledger failed", msg);
      return { error: msg };
    }
  }

  console.info("[poker] session created", {
    userId,
    sessionId: session.id,
  });
  return { session };
}

export async function updatePokerSession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
  body: PokerSessionBody
): Promise<{ session: PokerSession } | { error: string }> {
  const parsed = parsePokerSessionBody(body);
  if (!parsed.ok) return { error: parsed.error };

  const fxResolved = await resolveSessionFx(body, parsed.data.playedAt);
  if (!fxResolved.ok) return { error: fxResolved.error };

  const data = { ...parsed.data, ...fxResolved.fx };
  if (data.sessionType === "cash_game") {
    const ok = await verifyPokerGame(supabase, userId, data.gameId!);
    if (!ok) return { error: "Invalid game" };
  }

  const { data: existingRow, error: fetchErr } = await supabase
    .from("poker_sessions")
    .select("*, poker_games(*)")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (fetchErr) return { error: fetchErr.message };
  if (!existingRow) return { error: "Not found" };

  const previous = mapPokerSession(existingRow);

  let isOnline = false;
  if (data.location) {
    const locationRecord = await upsertPokerLocation(supabase, userId, data.location);
    isOnline = locationRecord.isOnline;
  }

  const { data: row, error: updateErr } = await supabase
    .from("poker_sessions")
    .update({
      ...pokerSessionRowFromParsed(data),
      is_online: isOnline,
      savings_transaction_id: null,
    })
    .eq("id", sessionId)
    .eq("user_id", userId)
    .select("*, poker_games(*)")
    .single();

  if (updateErr) {
    console.error("[poker] update failed", updateErr.message);
    return { error: updateErr.message };
  }

  let session = mapPokerSession(row);

  let txId: string | null = null;
  try {
    txId = await resyncPokerLedger(supabase, userId, previous, session);
    if (txId) {
      const { data: withTx, error: linkErr } = await supabase
        .from("poker_sessions")
        .update({ savings_transaction_id: txId })
        .eq("id", sessionId)
        .eq("user_id", userId)
        .select("*, poker_games(*)")
        .single();
      if (linkErr) throw new Error(linkErr.message);
      if (withTx) session = mapPokerSession(withTx);
    }
  } catch (ledgerErr) {
    // The session is saved without a ledger entry; saving it again writes one.
    if (txId) await undoPokerLedgerEntry(supabase, userId, txId, sessionId);
    const msg = ledgerErr instanceof Error ? ledgerErr.message : "Ledger sync failed";
    console.error("[poker] update ledger failed", { sessionId, msg });
    return { error: msg };
  }

  console.info("[poker] session updated", {
    userId,
    sessionId,
    currency: session.currency,
  });
  return { session };
}
