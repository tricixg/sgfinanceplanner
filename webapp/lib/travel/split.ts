import type { SupabaseClient } from "@supabase/supabase-js";
import type { TravelExpenseSplit, TravelSplitInput } from "@/lib/travel/types";
import { callLedgerRpc } from "@/lib/supabase/rpc";

const AMOUNT_EPS = 0.005;

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function myShareFromSplit(split: TravelExpenseSplit | null, fullAmount: number): number {
  if (!split) return fullAmount;
  const mine = split.shares.find((s) => s.companionId == null);
  return mine ? mine.shareAmount : fullAmount;
}

/**
 * How much of an expense's linked reimbursements comes back to your own share.
 * Reimbursements first cover the other people's shares (companion settlements
 * are linked to the expense too); only the rest reduces what you spent.
 */
export function myReimbursedShare(
  fullAmount: number,
  myShare: number,
  reimbursed: number
): number {
  const othersShare = Math.max(0, fullAmount - myShare);
  return roundMoney(Math.min(myShare, Math.max(0, reimbursed - othersShare)));
}

export function validateSplitInput(
  totalAmount: number,
  companionIds: Set<string>,
  input: TravelSplitInput | null | undefined
): { ok: true; split: TravelExpenseSplit | null } | { ok: false; error: string } {
  if (!input) {
    return { ok: true, split: null };
  }

  const paidByCompanionId = input.paidByCompanionId ?? null;
  if (paidByCompanionId && !companionIds.has(paidByCompanionId)) {
    return { ok: false, error: "Paid-by companion not on this trip" };
  }

  if (!input.shares?.length) {
    return { ok: false, error: "Split requires at least one share row" };
  }

  const seen = new Set<string | null>();
  let sum = 0;
  const shares: TravelExpenseSplit["shares"] = [];

  for (const row of input.shares) {
    const companionId = row.companionId ?? null;
    const key = companionId ?? "__me__";
    if (seen.has(key)) {
      return { ok: false, error: "Duplicate share row for the same person" };
    }
    seen.add(key);

    if (companionId && !companionIds.has(companionId)) {
      return { ok: false, error: "Share companion not on this trip" };
    }

    const shareAmount = roundMoney(Number(row.shareAmount));
    if (!(shareAmount >= 0)) {
      return { ok: false, error: "Share amounts must be zero or positive" };
    }
    sum += shareAmount;
    shares.push({ companionId, shareAmount });
  }

  if (!seen.has("__me__")) {
    return { ok: false, error: "Your share is required when splitting" };
  }

  if (Math.abs(sum - totalAmount) > AMOUNT_EPS) {
    return {
      ok: false,
      error: `Shares must sum to ${roundMoney(totalAmount)} (got ${roundMoney(sum)})`,
    };
  }

  return {
    ok: true,
    split: { paidByCompanionId, shares },
  };
}

/** Migration that adds travel_expense_split_save. */
export const MULTI_STEP_WRITES_MIGRATION = "099_multi_step_writes.sql";

/**
 * Replaces an expense's split (header and shares) in one database transaction
 * (DATA-07). Before, the shares were deleted and then re-inserted, so a
 * refused insert left the expense with no shares.
 */
export async function upsertExpenseSplit(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  expenseId: string,
  split: TravelExpenseSplit | null
): Promise<void> {
  await callLedgerRpc<null>(
    supabase,
    "travel_expense_split_save",
    {
      p_user_id: userId,
      p_trip_id: tripId,
      p_expense_id: expenseId,
      p_split: split
        ? {
            paid_by_companion_id: split.paidByCompanionId,
            shares: split.shares.map((s) => ({
              companion_id: s.companionId,
              share_amount: s.shareAmount,
            })),
          }
        : null,
    },
    MULTI_STEP_WRITES_MIGRATION
  );
}

export function mapSplitFromDb(
  splitRow: Record<string, unknown> | null,
  shareRows: Record<string, unknown>[]
): TravelExpenseSplit | null {
  if (!splitRow) return null;
  return {
    paidByCompanionId: splitRow.paid_by_companion_id
      ? String(splitRow.paid_by_companion_id)
      : null,
    shares: shareRows.map((r) => ({
      companionId: r.companion_id ? String(r.companion_id) : null,
      shareAmount: Number(r.share_amount ?? 0),
    })),
  };
}
