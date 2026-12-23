import type { SupabaseClient } from "@supabase/supabase-js";
import { applyFundTransaction } from "@/lib/funds/ledger";
import type { Fund } from "@/lib/funds/types";
import { isPersistedId } from "@/lib/sync/save-error";
import { assertNoHistory, saveList } from "@/lib/sync/save-list";

/**
 * Save fund names, notes, order and visibility. A fund is deleted only when its id is in
 * `deletedIds`, and never while it has transactions (the database also refuses it, migration 103). An existing
 * fund's balance only changes through its ledger.
 */
export async function saveFundsConfig(
  supabase: SupabaseClient,
  userId: string,
  incoming: Partial<Fund>[],
  deletedIds: unknown = []
): Promise<void> {
  await saveList(supabase, {
    table: "investment_funds",
    userId,
    items: incoming,
    deletedIds,
    toRow: (f, i) => {
      const row = {
        notes: f.notes ?? "",
        sort_order: f.sortOrder ?? i,
        updated_at: new Date().toISOString(),
      };
      return isPersistedId(f.id)
        ? { ...row, name: f.name ?? "", hidden: f.hidden === true }
        : { ...row, name: f.name ?? "New fund", balance: 0 };
    },
    beforeDelete: (ids) =>
      assertNoHistory(supabase, {
        table: "fund_transactions",
        column: "fund_id",
        ids,
        message:
          "A fund with transaction history can't be deleted — hide it instead so its history is kept.",
      }),
    onInserted: async (fundId, f) => {
      const opening = typeof f.balance === "number" ? f.balance : 0;
      if (opening === 0) return;
      await applyFundTransaction(supabase, {
        userId,
        fundId,
        amount: opening,
        kind: "deposit",
        note: "Opening balance",
      });
    },
  });
}
