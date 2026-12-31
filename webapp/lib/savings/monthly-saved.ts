import type { SupabaseClient } from "@supabase/supabase-js";
import { goalMonthlyShare, isGoalActiveInMonth } from "@/lib/finance/budget";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { mapGoal } from "@/lib/savings/db-mappers";
import type { SavingsGoal } from "@/lib/savings/types";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  savingsOccurredAtLowerBound,
  savingsOccurredAtUpperBoundExclusive,
} from "@/lib/transactions/date-range";

/** Note on the row that sets a new account's / fund's starting balance (save-accounts.ts, funds/save.ts). */
export const OPENING_BALANCE_NOTE = "Opening balance";

export type MonthlySaved = {
  /** Net amount this user moved into the linked places in the month; null when no goal is linked. */
  saved: number | null;
  /** Active goals with a monthly amount but no linked place of this user's to track. */
  unlinkedGoals: number;
};

export type SavedMovement = {
  /** Account, pool or fund id. */
  placeId: string;
  kind: string;
  /** Signed: money out is negative. */
  amount: number;
  note: string;
};

/** The place a goal's money sits in, same precedence as the Savings tab. */
function linkedPlaceId(g: SavingsGoal): string | null {
  return g.linkedAccountId ?? g.linkedPoolId ?? g.linkedFundId;
}

/**
 * Net movement across the distinct places linked to goals active in `ym`. Each place counts once
 * however many goals share it, and a transfer between two linked places cancels out.
 * "adjustment" rows count because account transfers are recorded as adjustments. Opening balances
 * and fund payouts (profit) are not money saved this month.
 */
export function monthlySaved(
  goals: SavingsGoal[],
  /** Accounts, pools and funds this user can record movements in. */
  ownPlaceIds: Set<string>,
  movements: SavedMovement[],
  userId: string,
  ym: string
): MonthlySaved {
  const places = new Set<string>();
  let unlinkedGoals = 0;
  for (const g of goals) {
    if (!isGoalActiveInMonth(g, ym)) continue;
    const place = linkedPlaceId(g);
    if (place && ownPlaceIds.has(place)) places.add(place);
    else if (goalMonthlyShare(g, userId) > 0) unlinkedGoals += 1;
  }
  if (places.size === 0) return { saved: null, unlinkedGoals };

  const saved = movements
    .filter(
      (m) => places.has(m.placeId) && m.kind !== "payout" && m.note !== OPENING_BALANCE_NOTE
    )
    .reduce((sum, m) => sum + m.amount, 0);
  return { saved: roundMoney(saved), unlinkedGoals };
}

type Row = Record<string, unknown>;

async function rowsOf(
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}

/** Loads this user's goals and their own movements for `ym` (Singapore month). */
export async function loadMonthlySaved(
  supabase: SupabaseClient,
  userId: string,
  ym: string
): Promise<MonthlySaved> {
  const [y, m] = ym.split("-").map(Number);
  const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, "0");
  const from = savingsOccurredAtLowerBound(`${ym}-01`);
  const before = savingsOccurredAtUpperBoundExclusive(`${ym}-${lastDay}`);

  // Only this user's rows: a partner's pool deposits aren't part of this user's budget.
  const movementsQuery = (table: "savings_transactions" | "fund_transactions") =>
    fetchAllRows<Row>((rFrom, rTo) =>
      supabase
        .from(table)
        .select("*")
        .eq("user_id", userId)
        .gte("occurred_at", from)
        .lt("occurred_at", before)
        .order("occurred_at")
        .order("id")
        .range(rFrom, rTo)
    );

  const loadHousehold = async () => {
    const members = await rowsOf(
      supabase.from("household_members").select("household_id").eq("user_id", userId)
    );
    const householdId = members[0]?.household_id;
    if (!householdId) return { sharedGoals: [], pools: [] };
    const [sharedGoals, pools] = await Promise.all([
      rowsOf(
        supabase
          .from("savings_goals")
          .select("*")
          .eq("scope", "shared")
          .eq("household_id", householdId)
      ),
      rowsOf(supabase.from("savings_pools").select("id").eq("household_id", householdId)),
    ]);
    return { sharedGoals, pools };
  };

  const [ownGoals, household, accounts, funds, savingsRows, fundRows] = await Promise.all([
    rowsOf(
      supabase
        .from("savings_goals")
        .select("*")
        .eq("scope", "individual")
        .eq("owner_user_id", userId)
    ),
    loadHousehold(),
    rowsOf(supabase.from("user_savings_accounts").select("id").eq("user_id", userId)),
    rowsOf(supabase.from("investment_funds").select("id").eq("user_id", userId)),
    movementsQuery("savings_transactions"),
    movementsQuery("fund_transactions"),
  ]);

  const movements = [...savingsRows, ...fundRows].map((r) => ({
    placeId: String(r.account_id ?? r.pool_id ?? r.fund_id ?? ""),
    kind: String(r.kind ?? ""),
    amount: Number(r.amount ?? 0),
    note: String(r.note ?? ""),
  }));
  const ownPlaceIds = new Set([...accounts, ...household.pools, ...funds].map((r) => String(r.id)));
  const goals = [...ownGoals, ...household.sharedGoals].map((r) => mapGoal(r));
  return monthlySaved(goals, ownPlaceIds, movements, userId, ym);
}
