import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFinancialAccount } from "@/lib/expenses/auto-payment";
import { findIncomeCategoryBySlug } from "@/lib/income/load";
import { applyTransaction, deleteSavingsTransaction } from "@/lib/savings/ledger";
import { sgtNowTimeHms, sgtSpentAtToIso, sgtTodayYmd } from "@/lib/time/sgt";
import { roundMoney } from "@/lib/travel/split";
import type { TravelExpenseRow } from "@/lib/travel/types";

const AMOUNT_EPS = 0.005;

export function travelReimbursementDepositNote(tripName: string): string {
  return `lump reimbursement: ${tripName.trim()}`;
}

/** Note on a settlement deposit linked to one trip expense. */
export function travelShareReimbursementNote(
  tripName: string,
  companionName: string,
  expense: Pick<TravelExpenseRow, "subCategory" | "spentAt">
): string {
  return `share reimbursement: ${tripName.trim()} — ${companionName.trim()} · ${expense.subCategory} ${expense.spentAt.slice(0, 10)}`;
}

/** ISO instant for a settlement deposit — today uses current SGT time; past dates use noon SGT. */
export function settlementDepositOccurredAt(settledAt: string, now: Date = new Date()): string {
  const date = settledAt.slice(0, 10);
  const time = date === sgtTodayYmd(now) ? sgtNowTimeHms(now) : "12:00:00";
  return sgtSpentAtToIso(date, time);
}

export type SettlementAllocation = { expenseId: string; amount: number };

export type AllocationExpense = Pick<
  TravelExpenseRow,
  "id" | "amount" | "spentAt" | "spentTime" | "split" | "reimbursedAmount"
>;

/**
 * Spread money received from a companion across the trip expenses you paid on
 * which they have a share, oldest first. Earlier received settlements from the
 * same companion are assumed to have covered the oldest shares already.
 * Each allocation is also capped by what is left to reimburse on the expense.
 * Whatever cannot be matched to a share is returned as `unallocated`.
 */
export function allocateSettlementToExpenses(
  companionId: string,
  expenses: AllocationExpense[],
  priorReceived: number,
  amount: number
): { allocations: SettlementAllocation[]; unallocated: number } {
  const owed = expenses
    .filter((e) => e.split && e.split.paidByCompanionId == null)
    .map((e) => ({
      expense: e,
      share:
        e.split!.shares.find((s) => s.companionId === companionId)?.shareAmount ?? 0,
    }))
    .filter((x) => x.share > AMOUNT_EPS)
    .sort((a, b) => {
      const ka = `${a.expense.spentAt.slice(0, 10)} ${a.expense.spentTime ?? ""}`;
      const kb = `${b.expense.spentAt.slice(0, 10)} ${b.expense.spentTime ?? ""}`;
      if (ka !== kb) return ka < kb ? -1 : 1;
      return a.expense.id < b.expense.id ? -1 : 1;
    });

  let skip = Math.max(0, priorReceived);
  let left = roundMoney(amount);
  const allocations: SettlementAllocation[] = [];

  for (const { expense, share } of owed) {
    if (left <= AMOUNT_EPS) break;
    const covered = Math.min(skip, share);
    skip -= covered;
    const shareLeft = share - covered;
    const roomOnExpense = expense.amount - expense.reimbursedAmount;
    const take = roundMoney(Math.min(left, shareLeft, roomOnExpense));
    if (take <= AMOUNT_EPS) continue;
    allocations.push({ expenseId: expense.id, amount: take });
    left = roundMoney(left - take);
  }

  return { allocations, unallocated: left > AMOUNT_EPS ? left : 0 };
}

/**
 * Deposit money received from a companion. Parts that repay their share of an
 * expense you paid are linked to that expense, so its Travel budget "used" is
 * reduced (and they are not counted as income). Any remainder is a lump
 * "Others" income deposit.
 */
export async function applyReceivedSettlementDeposit(
  supabase: SupabaseClient,
  userId: string,
  input: {
    financialAccountId: string;
    tripName: string;
    companionId: string;
    companionName: string;
    amount: number;
    settledAt: string;
    expenses: (AllocationExpense & Pick<TravelExpenseRow, "subCategory">)[];
    priorReceived: number;
  }
): Promise<{ savingsTransactionId: string; note: string; savingsTransactionIds: string[] }> {
  const account = await loadFinancialAccount(supabase, userId, input.financialAccountId);
  if (!account) {
    throw new Error("Account not found");
  }
  if (account.accountType !== "cash" || !account.savingsAccountId) {
    throw new Error("Select a cash account linked to savings");
  }

  const { allocations, unallocated } = allocateSettlementToExpenses(
    input.companionId,
    input.expenses,
    input.priorReceived,
    input.amount
  );

  const [othersCategory, reimbursementCategory] = await Promise.all([
    unallocated > 0 ? findIncomeCategoryBySlug(supabase, userId, "others") : null,
    allocations.length > 0 ? findIncomeCategoryBySlug(supabase, userId, "reimbursement") : null,
  ]);
  if (unallocated > 0 && !othersCategory) {
    throw new Error("Others income category not found");
  }

  const occurredAt = settlementDepositOccurredAt(input.settledAt);
  const byId = new Map(input.expenses.map((e) => [e.id, e]));
  const ids: string[] = [];

  try {
    for (const alloc of allocations) {
      const expense = byId.get(alloc.expenseId)!;
      const note = travelShareReimbursementNote(input.tripName, input.companionName, expense);
      const txn = await applyTransaction(supabase, {
        userId,
        accountId: account.savingsAccountId,
        amount: alloc.amount,
        kind: "deposit",
        incomeCategoryId: reimbursementCategory?.id ?? null,
        note,
        occurredAt,
        sourceRecordType: "expense",
        sourceRecordId: alloc.expenseId,
      });
      ids.push(txn.id);
    }

    if (unallocated > 0) {
      const note = travelReimbursementDepositNote(input.tripName);
      const txn = await applyTransaction(supabase, {
        userId,
        accountId: account.savingsAccountId,
        amount: unallocated,
        kind: "deposit",
        incomeCategoryId: othersCategory!.id,
        note,
        occurredAt,
      });
      ids.push(txn.id);
    }
  } catch (err) {
    // Undo the deposits already made so the settlement can be retried cleanly.
    for (const id of ids) {
      await deleteSavingsTransaction(supabase, userId, id).catch((e: unknown) =>
        console.error("[travel-settlement-ledger] rollback failed", { id, e })
      );
    }
    throw err;
  }

  console.info("[travel-settlement-ledger] deposit applied", {
    userId,
    financialAccountId: input.financialAccountId,
    linkedExpenses: allocations.length,
    unallocated,
    savingsTransactionIds: ids,
  });

  const note =
    allocations.length > 0
      ? `share reimbursement: ${input.tripName.trim()} — ${input.companionName.trim()} (${allocations.length} expense${allocations.length === 1 ? "" : "s"}${unallocated > 0 ? ` + ${unallocated.toFixed(2)} lump` : ""})`
      : travelReimbursementDepositNote(input.tripName);

  return { savingsTransactionId: ids[0], note, savingsTransactionIds: ids };
}
