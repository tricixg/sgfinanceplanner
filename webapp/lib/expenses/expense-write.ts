import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense } from "@/lib/savings/types";
import { mapExpense } from "@/lib/savings/db-mappers";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import { syncSettlementAfterExpenseDelete } from "@/lib/travel/settlement-sync";
import type { ExpenseLedgerPlan } from "@/lib/expenses/ledger-sync";

/** Migration that adds the expense create/delete functions used below. */
export const EXPENSE_LEDGER_MIGRATION = "073_expense_ledger_functions.sql";

export type CreateExpenseWithLedgerInput = {
  /** expenses columns, as they would be sent to `.insert()`. */
  row: Record<string, unknown>;
  /** Instalment loan paid by this expense: outstanding -= amount. */
  loanId?: string | null;
  /** BNPL plan paid by this expense: months_paid += 1. */
  bnplId?: string | null;
  /** Fund that receives this expense's amount as a deposit. */
  fund?: { fundId: string; note: string } | null;
  /** Cash withdrawal or card ledger row (see planExpenseLedger). */
  ledger?: ExpenseLedgerPlan | null;
  /** Idempotency key; a retry returns the first expense and writes nothing. */
  clientRequestId?: string | null;
};

/**
 * Inserts an expense and applies all of its ledger effects (loan, BNPL,
 * fund, cash withdrawal / card ledger row) in one database transaction.
 * Any failure ("Insufficient balance", "Loan not found", …) leaves nothing
 * behind.
 */
export async function createExpenseWithLedger(
  supabase: SupabaseClient,
  userId: string,
  input: CreateExpenseWithLedgerInput
): Promise<{ expense: Expense; replayed: boolean }> {
  const result = await callLedgerRpc<{ expense: Record<string, unknown>; replayed: boolean }>(
    supabase,
    "expense_create_with_ledger",
    {
      p_user_id: userId,
      p_expense: input.row,
      p_loan_id: input.loanId ?? null,
      p_bnpl_id: input.bnplId ?? null,
      p_fund: input.fund ? { fund_id: input.fund.fundId, note: input.fund.note } : null,
      p_ledger: input.ledger ?? null,
      p_client_request_id: input.clientRequestId ?? null,
    },
    EXPENSE_LEDGER_MIGRATION
  );
  return { expense: mapExpense(result.expense), replayed: result.replayed };
}

/** Start of the message the database raises when an expense delete is refused. */
export const EXPENSE_DELETE_BLOCKED_PREFIX = "Can't delete this payment:";

/** True for the "Can't delete this payment: …" refusals from expense_delete_with_ledger. */
export function isExpenseDeleteBlocked(message: string): boolean {
  return message.startsWith(EXPENSE_DELETE_BLOCKED_PREFIX);
}

/**
 * Reverses an expense's ledger entries, deletes it, and restores what it paid
 * (loan / personal loan outstanding, BNPL months, fund deposit) — one database
 * transaction. If any of that can't be done (e.g. the fund no longer holds
 * enough to reverse a recurring-invest payment) the delete is refused with a
 * "Can't delete this payment: …" message and nothing changes (migration 076).
 * Returns null when the expense doesn't exist.
 */
export async function deleteExpenseWithLedger(
  supabase: SupabaseClient,
  userId: string,
  expenseId: string
): Promise<{ expense: Record<string, unknown> } | null> {
  const result = await callLedgerRpc<{ expense: Record<string, unknown> } | null>(
    supabase,
    "expense_delete_with_ledger",
    {
      p_user_id: userId,
      p_expense_id: expenseId,
      p_restore_bnpl: true,
      p_reverse_fund: true,
    },
    // The function exists since 073; 076 replaced it with the refusing version.
    EXPENSE_LEDGER_MIGRATION
  );
  if (!result) return null;
  const deleted = mapExpense(result.expense as Parameters<typeof mapExpense>[0]);
  await syncSettlementAfterExpenseDelete(supabase, userId, {
    id: deleted.id,
    amount: deleted.amount,
    category: deleted.category,
    note: deleted.note ?? "",
    spentAt: deleted.spentAt,
    financialAccountId: deleted.financialAccountId ?? null,
  });
  return { expense: result.expense };
}

/** Migration that adds expense_update_with_ledger. */
export const EXPENSE_UPDATE_MIGRATION = "097_expense_update_with_ledger.sql";

/** expenses columns an edit may change, as sent to the database. */
export type ExpenseEditPatch = {
  amount?: number;
  category?: string;
  note?: string;
  spent_at?: string;
  spent_time?: string;
  payment_channel?: string | null;
  budget_line_id?: string | null;
};

/** Refusals from expense_update_with_ledger that the user can act on (400). */
export const EXPENSE_EDIT_REFUSALS: readonly string[] = [
  "Amount must be a number above 0",
  "Can't change the amount of a loan, BNPL or fund payment. Delete it and record it again.",
  "This payment is linked to more than one cash entry. Delete it and record it again.",
  "Insufficient balance",
];

export function isExpenseEditRefusal(message: string): boolean {
  return EXPENSE_EDIT_REFUSALS.includes(message);
}

/**
 * Edits an expense and keeps its ledger entry equal to it in one database
 * transaction (DATA-05): the cash withdrawal moves the account balance by the
 * change in amount, the card ledger row gets the new amount, date, category
 * and note. Returns null when the expense doesn't exist.
 */
export async function updateExpenseWithLedger(
  supabase: SupabaseClient,
  userId: string,
  expenseId: string,
  patch: ExpenseEditPatch
): Promise<Expense | null> {
  if (patch.amount !== undefined && !(Number.isFinite(patch.amount) && patch.amount > 0)) {
    throw new Error("Amount must be a number above 0");
  }
  const row = await callLedgerRpc<Record<string, unknown> | null>(
    supabase,
    "expense_update_with_ledger",
    { p_user_id: userId, p_expense_id: expenseId, p_patch: patch },
    EXPENSE_UPDATE_MIGRATION
  );
  if (!row) return null;
  console.info("[expense-write] expense updated with ledger", {
    userId,
    expenseId,
    fields: Object.keys(patch),
  });
  return mapExpense(row as Parameters<typeof mapExpense>[0]);
}
