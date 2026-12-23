import type { SupabaseClient } from "@supabase/supabase-js";
import { callLedgerRpc } from "@/lib/supabase/rpc";

export type UnlinkPartnerResult = {
  householdId: string;
  memberIds: string[];
  deletedPools: number;
  deletedSharedGoals: number;
  deletedPoolTransactions: number;
};

/** Migration that adds household_unlink_partner. */
export const UNLINK_PARTNER_MIGRATION = "099_multi_step_writes.sql";

/**
 * Dissolve a paired household: wipe shared pools/goals/ledger, delete the household,
 * and give each member a fresh solo household (safe for linking a new partner later).
 *
 * One database transaction (household_unlink_partner, DATA-07): it used to be
 * eight separate calls, and a failure part-way could leave a member with no
 * household. Needs the service-role client, as before.
 */
export async function unlinkPartner(
  admin: SupabaseClient,
  userId: string
): Promise<UnlinkPartnerResult> {
  const raw = await callLedgerRpc<Record<string, unknown>>(
    admin,
    "household_unlink_partner",
    { p_user_id: userId },
    UNLINK_PARTNER_MIGRATION
  );

  const result: UnlinkPartnerResult = {
    householdId: String(raw.householdId),
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : [],
    deletedPools: Number(raw.deletedPools ?? 0),
    deletedSharedGoals: Number(raw.deletedSharedGoals ?? 0),
    deletedPoolTransactions: Number(raw.deletedPoolTransactions ?? 0),
  };

  console.info("[household/unlink] partner unlinked", {
    initiatedBy: userId,
    ...result,
  });

  return result;
}
