import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFinancialAccount } from "@/lib/expenses/auto-payment";
import { findIncomeCategoryBySlug } from "@/lib/income/load";
import { applyTransaction, deleteSavingsTransaction } from "@/lib/savings/ledger";
import { pokerPlayedAtToLedgerIso } from "@/lib/poker/played-at";
import { pokerProfitSgd } from "@/lib/fx/convert";
import { sessionGameLabel } from "@/lib/poker/types";
import type { PokerSession } from "@/lib/poker/types";

export function pokerLedgerNote(session: PokerSession): string {
  const loc = session.location.trim();
  const game = sessionGameLabel(session);
  const parts = ["Poker"];
  if (session.sessionType === "tournament") {
    const tName = session.tournamentName?.trim();
    if (tName) parts.push(tName);
  }
  if (game !== "—") parts.push(game);
  if (loc) parts.push(`@ ${loc}`);
  if (parts.length === 1) return `Poker session ${session.playedAt}`;
  return parts.join(" · ");
}

export async function createPokerLedger(
  supabase: SupabaseClient,
  userId: string,
  session: PokerSession
): Promise<string | null> {
  if (!session.financialAccountId) {
    console.info("[poker-ledger] skip — no account", { sessionId: session.id });
    return null;
  }

  const profit = pokerProfitSgd(session);
  if (profit === 0) {
    console.info("[poker-ledger] skip — zero profit", { sessionId: session.id });
    return null;
  }

  const account = await loadFinancialAccount(
    supabase,
    userId,
    session.financialAccountId
  );
  if (!account?.savingsAccountId) {
    throw new Error("Poker account must be a cash account linked to savings");
  }

  const note = pokerLedgerNote(session);
  const occurredAt = pokerPlayedAtToLedgerIso(session.playedAt);

  if (profit > 0) {
    const pokerCat = await findIncomeCategoryBySlug(supabase, userId, "poker");
    if (!pokerCat) {
      throw new Error("Poker income category not found");
    }
    const tx = await applyTransaction(supabase, {
      userId,
      accountId: account.savingsAccountId,
      amount: profit,
      kind: "deposit",
      occurredAt,
      note,
      incomeCategoryId: pokerCat.id,
    });
    console.info("[poker-ledger] deposit created", {
      sessionId: session.id,
      txId: tx.id,
    });
    return tx.id;
  }

  const tx = await applyTransaction(supabase, {
    userId,
    accountId: account.savingsAccountId,
    amount: -Math.abs(profit),
    kind: "withdrawal",
    occurredAt,
    note,
    excludeFromBudget: true,
  });
  console.info("[poker-ledger] withdrawal created", {
    sessionId: session.id,
    txId: tx.id,
  });
  return tx.id;
}

/**
 * Undoes a session's ledger entry: restores the cash balance and removes the
 * ledger row in one database transaction (ledger_delete_savings_transaction).
 * Earlier this wrote a "Reversal" deposit and then deleted the original row,
 * which left the reversal row behind, so the account's ledger rows no longer
 * added up to its balance (DATA-03).
 */
export async function reversePokerLedger(
  supabase: SupabaseClient,
  userId: string,
  session: PokerSession
): Promise<void> {
  if (!session.savingsTransactionId) return;

  const deleted = await deleteSavingsTransaction(
    supabase,
    userId,
    session.savingsTransactionId
  );

  console.info(deleted ? "[poker-ledger] reversed" : "[poker-ledger] reverse skipped — row not found", {
    sessionId: session.id,
    txId: session.savingsTransactionId,
  });
}

/** Reverse any existing ledger entry, then create one for the updated session if needed. */
export async function resyncPokerLedger(
  supabase: SupabaseClient,
  userId: string,
  previous: PokerSession,
  updated: PokerSession
): Promise<string | null> {
  await reversePokerLedger(supabase, userId, previous);
  const txId = await createPokerLedger(supabase, userId, updated);
  console.info("[poker-ledger] resynced", {
    sessionId: updated.id,
    previousTxId: previous.savingsTransactionId,
    newTxId: txId,
  });
  return txId;
}
