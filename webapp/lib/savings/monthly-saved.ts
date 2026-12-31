import type { SupabaseClient } from "@supabase/supabase-js";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  savingsOccurredAtLowerBound,
  savingsOccurredAtUpperBoundExclusive,
} from "@/lib/transactions/date-range";

/**
 * Net amount this user put towards savings goals in `ym` (Singapore month): the sum of their
 * account, pool and fund transactions tagged with a goal. These are the same rows that move a
 * goal's saved amount; money moved without a goal doesn't count, whatever account it is in.
 */
export async function loadMonthlySaved(
  supabase: SupabaseClient,
  userId: string,
  ym: string
): Promise<number> {
  const [y, m] = ym.split("-").map(Number);
  const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, "0");
  const from = savingsOccurredAtLowerBound(`${ym}-01`);
  const before = savingsOccurredAtUpperBoundExclusive(`${ym}-${lastDay}`);

  // Only this user's rows: a partner's deposits to a shared goal aren't part of this user's budget.
  const goalRows = (table: "savings_transactions" | "fund_transactions") =>
    fetchAllRows<{ amount: unknown }>((rFrom, rTo) =>
      supabase
        .from(table)
        .select("amount")
        .eq("user_id", userId)
        .not("goal_id", "is", null)
        .gte("occurred_at", from)
        .lt("occurred_at", before)
        .order("occurred_at")
        .order("id")
        .range(rFrom, rTo)
    );

  const [savings, funds] = await Promise.all([
    goalRows("savings_transactions"),
    goalRows("fund_transactions"),
  ]);
  return roundMoney([...savings, ...funds].reduce((sum, r) => sum + Number(r.amount ?? 0), 0));
}
