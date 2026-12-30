import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export type ReimbursementTotalsBySource = {
  expense: Map<string, number>;
  budget: Map<string, number>;
  /** Reimbursements of cash account rows (withdrawals). */
  savings?: Map<string, number>;
  /**
   * Travel expenses a companion paid, keyed by expense id → full amount. None
   * of it is your budget spend: your share counts when you pay them back (that
   * repayment is its own Travel expense).
   */
  companionPaid?: Map<string, number>;
};

/** Amount to take off an expense's gross for budget "used" (reimbursed, or all of it if a companion paid). */
export function expenseBudgetDeduction(
  totals: ReimbursementTotalsBySource,
  expenseId: string
): number {
  return (totals.expense.get(expenseId) ?? 0) + (totals.companionPaid?.get(expenseId) ?? 0);
}

const AMOUNT_EPS = 0.001;

export function netBudgetSpend(gross: number, reimbursed: number): number {
  const net = Math.round((gross - reimbursed) * 100) / 100;
  return net <= AMOUNT_EPS ? 0 : Math.max(0, net);
}

/** What can still be reimbursed, in whole cents. Never negative. */
export function remainingReimbursable(amount: number, reimbursed: number): number {
  return netBudgetSpend(Math.abs(amount), reimbursed);
}

export type ReimbursementStatus = "none" | "partial" | "full";

export function reimbursementStatus(amount: number, reimbursed: number): ReimbursementStatus {
  if (reimbursed <= AMOUNT_EPS) return "none";
  if (reimbursed >= amount - AMOUNT_EPS) return "full";
  return "partial";
}

function addToMap(map: Map<string, number>, id: string, amount: number): void {
  if (!(amount > 0)) return;
  map.set(id, (map.get(id) ?? 0) + amount);
}

/** Sum linked reimbursement deposits / income by source record id. */
export async function loadReimbursementTotals(
  supabase: SupabaseClient,
  userId: string
): Promise<ReimbursementTotalsBySource> {
  const expense = new Map<string, number>();
  const budget = new Map<string, number>();
  const savings = new Map<string, number>();

  type SourceRow = {
    source_record_type: unknown;
    source_record_id: unknown;
    amount: unknown;
  };
  // Paged: PostgREST silently truncates at 1,000 rows (DATA-004).
  type SplitRow = { expense_id: unknown };
  type ShareRow = { expense_id: unknown; share_amount: unknown };
  const [savingsRows, budgetRows, companionPaidRows, companionShareRows] = await Promise.all([
    fetchAllRows<SourceRow>((from, to) =>
      supabase
        .from("savings_transactions")
        .select("source_record_type, source_record_id, amount")
        .eq("user_id", userId)
        .eq("kind", "deposit")
        .not("source_record_type", "is", null)
        .not("source_record_id", "is", null)
        .order("occurred_at")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<SourceRow>((from, to) =>
      supabase
        .from("budget_transactions")
        .select("source_record_type, source_record_id, amount")
        .eq("user_id", userId)
        .eq("transaction_type", "income")
        .not("source_record_type", "is", null)
        .not("source_record_id", "is", null)
        .order("spent_at")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<SplitRow>((from, to) =>
      supabase
        .from("travel_expense_splits")
        .select("expense_id")
        .eq("user_id", userId)
        .not("paid_by_companion_id", "is", null)
        .order("expense_id")
        .range(from, to)
    ),
    fetchAllRows<ShareRow>((from, to) =>
      supabase
        .from("travel_expense_split_shares")
        .select("expense_id, share_amount")
        .eq("user_id", userId)
        .order("expense_id")
        .order("companion_id")
        .range(from, to)
    ),
  ]);

  for (const row of savingsRows) {
    const type = String(row.source_record_type);
    const id = String(row.source_record_id);
    const amt = Math.abs(Number(row.amount ?? 0));
    if (type === "expense") addToMap(expense, id, amt);
    else if (type === "budget") addToMap(budget, id, amt);
    else if (type === "savings") addToMap(savings, id, amt);
  }

  for (const row of budgetRows) {
    const type = String(row.source_record_type);
    const id = String(row.source_record_id);
    const amt = Math.abs(Number(row.amount ?? 0));
    if (type === "expense") addToMap(expense, id, amt);
    else if (type === "budget") addToMap(budget, id, amt);
    else if (type === "savings") addToMap(savings, id, amt);
  }

  const companionPaid = new Set(companionPaidRows.map((r) => String(r.expense_id)));
  // Sum of every share (yours included) = the expense's full amount.
  const companionPaidTotals = new Map<string, number>();
  for (const row of companionShareRows) {
    const id = String(row.expense_id);
    if (!companionPaid.has(id)) continue;
    addToMap(companionPaidTotals, id, Number(row.share_amount ?? 0));
  }

  console.info("[reimburse-totals] loaded", {
    userId,
    expenseSources: expense.size,
    budgetSources: budget.size,
    savingsSources: savings.size,
    companionPaidExpenses: companionPaidTotals.size,
  });

  return { expense, budget, savings, companionPaid: companionPaidTotals };
}

export async function assertReimbursementAllowed(
  supabase: SupabaseClient,
  userId: string,
  recordType: "expense" | "budget" | "savings",
  sourceId: string,
  grossAmount: number,
  reimburseAmount: number,
  totals?: ReimbursementTotalsBySource
): Promise<void> {
  if (!(reimburseAmount > 0)) throw new Error("Valid amount required");

  const maps = totals ?? (await loadReimbursementTotals(supabase, userId));
  const already = maps[recordType]?.get(sourceId) ?? 0;

  if (already + reimburseAmount > grossAmount + AMOUNT_EPS) {
    throw new Error("Reimbursement exceeds remaining amount");
  }
}
