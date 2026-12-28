import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBudgetLineRowsForMonth } from "@/lib/budget/load";
import { loadFinancialAccount } from "@/lib/expenses/auto-payment";
import { resolveBudgetLineId } from "@/lib/expenses/budget-match";
import { planExpenseLedger, type ExpenseLedgerPlan } from "@/lib/expenses/ledger-sync";
import { CARD_POOLS, poolOf, type ConversionSource } from "@/lib/miles/programs";
import { sgtSpentAtToIso } from "@/lib/time/sgt";

/** The conversion fee, to log as an expense on a credit card. */
export type ConversionFeeCharge = {
  amount: number;
  /** financial_accounts id of the credit card charged. */
  financialAccountId: string;
  /** Budget category name. */
  category: string;
  /** YYYY-MM-DD. */
  spentAt: string;
};

const FEE_TIME = "12:00:00";

/** Checks the fee details and builds the expense and card ledger row for miles_convert_with_fee. Reads only. */
export async function planFeeExpense(
  supabase: SupabaseClient,
  userId: string,
  program: ConversionSource,
  input: unknown
): Promise<{ fee: number; expense: Record<string, unknown>; ledger: ExpenseLedgerPlan }> {
  const f = (input ?? {}) as Partial<Record<keyof ConversionFeeCharge, unknown>>;
  const fee = typeof f.amount === "number" ? Math.round(f.amount * 100) / 100 : NaN;
  if (!Number.isFinite(fee) || fee <= 0) throw new Error("Enter a conversion fee above 0");
  const { spentAt, financialAccountId } = f;
  if (typeof spentAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(spentAt) || Number.isNaN(Date.parse(spentAt))) {
    throw new Error("Pick the date the fee was charged");
  }

  const account =
    typeof financialAccountId === "string" && financialAccountId
      ? await loadFinancialAccount(supabase, userId, financialAccountId)
      : null;
  if (account?.accountType !== "credit_card") throw new Error("Pick the card the fee was charged to");

  const lines = await loadBudgetLineRowsForMonth(supabase, userId, spentAt.slice(0, 7));
  const budgetLineId = resolveBudgetLineId(lines, typeof f.category === "string" ? f.category : "");
  const line = lines.find((l) => l.id === budgetLineId);
  if (!line) throw new Error("Pick a budget category for the fee");

  const note = `${CARD_POOLS[poolOf(program)].short} points to KrisFlyer conversion fee`;
  const ledger = await planExpenseLedger(
    supabase,
    userId,
    { id: "", financialAccountId: account.id, amount: fee, note, category: line.category, autoCategory: null, spentAt, spentTime: FEE_TIME },
    { occurredAt: sgtSpentAtToIso(spentAt, FEE_TIME) }
  );
  if (!ledger) throw new Error("Pick the card the fee was charged to");
  return {
    fee,
    expense: {
      category: line.category,
      budget_line_id: line.id,
      spent_at: spentAt,
      spent_time: FEE_TIME,
      note,
      financial_account_id: account.id,
    },
    ledger,
  };
}
