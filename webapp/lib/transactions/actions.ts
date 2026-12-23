import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFinancialAccount } from "@/lib/expenses/auto-payment";
import { restoreOtherLoanDrawDown } from "@/lib/other-loans/pay";
import { getBudgetTransactionById } from "@/lib/budget/transactions";
import {
  applyReimbursementCreditToStatement,
  previewStatementOutstanding,
  syncStatementAfterPaymentTransactionDelete,
  undoCardPaymentBySavingsTransaction,
  interestForReimbursementCredits,
} from "@/lib/credit-cards/card-statements/pay";
import { deleteSavingsTransaction, getSavingsTransactionById } from "@/lib/savings/ledger";
import { mapExpense, mapTransaction } from "@/lib/savings/db-mappers";
import { mapBudgetTransaction } from "@/lib/budget/mappers";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import { applyReimbursementBudgetImpact } from "@/lib/transactions/reimburse-budget-impact";
import { syncSettlementAfterDepositDelete, syncSettlementAfterExpenseDelete } from "@/lib/travel/settlement-sync";
import { formatReimbursementNote } from "@/lib/transactions/reimbursement-note";
import { sgtNowTimeHms, sgtSpentAtToIso, sgtTodayYmd } from "@/lib/time/sgt";
import { findIncomeCategoryBySlug, verifyIncomeCategory } from "@/lib/income/load";
import { deleteBenefitClaimByLedgerRecord, verifyBenefit } from "@/lib/benefits/load";

export type TransactionRecordType = "expense" | "savings" | "budget";

/** Migration that adds reimbursement_record. */
export const REIMBURSEMENT_MIGRATION = "099_multi_step_writes.sql";

export function normalizeRecordType(v: string): TransactionRecordType | null {
  return v === "expense" || v === "savings" || v === "budget" ? v : null;
}

/** Migration that adds transaction_delete_with_reimbursements. */
export const TRANSACTION_DELETE_MIGRATION = "100_transaction_delete_with_reimbursements.sql";

/** Ledger rows recorded as reimbursements of this transaction. Reads only. */
async function linkedReimbursementRecords(
  supabase: SupabaseClient,
  userId: string,
  recordType: TransactionRecordType,
  id: string
): Promise<{ recordType: "savings" | "budget"; recordId: string }[]> {
  const [savingsLinks, budgetLinks] = await Promise.all([
    supabase
      .from("savings_transactions")
      .select("id")
      .eq("user_id", userId)
      .eq("source_record_type", recordType)
      .eq("source_record_id", id),
    supabase
      .from("budget_transactions")
      .select("id")
      .eq("user_id", userId)
      .eq("source_record_type", recordType)
      .eq("source_record_id", id),
  ]);

  if (savingsLinks.error) throw new Error(savingsLinks.error.message);
  if (budgetLinks.error) throw new Error(budgetLinks.error.message);

  return [
    ...(savingsLinks.data ?? []).map((r) => ({ recordType: "savings" as const, recordId: String(r.id) })),
    ...(budgetLinks.data ?? []).map((r) => ({ recordType: "budget" as const, recordId: String(r.id) })),
  ];
}

export async function deleteTransactionWithLedger(
  supabase: SupabaseClient,
  userId: string,
  recordType: TransactionRecordType,
  id: string
): Promise<void> {
  // The reimbursements linked to this transaction (benefit claims, card
  // statement credits, ledger rows and balances) and, for an expense or card
  // row, the transaction itself go in one database transaction: refused as a
  // whole if any step can't be done (migration 100).
  const linked = await linkedReimbursementRecords(supabase, userId, recordType, id);
  const creditInterest = await interestForReimbursementCredits(supabase, userId, linked);
  const result = await callLedgerRpc<{
    reimbursements?: Record<string, unknown>[];
    expense?: Record<string, unknown>;
  }>(
    supabase,
    "transaction_delete_with_reimbursements",
    {
      p_user_id: userId,
      p_record_type: recordType,
      p_record_id: id,
      p_credit_interest: creditInterest,
    },
    TRANSACTION_DELETE_MIGRATION
  );

  // Travel settlements matched to a deleted deposit follow it (separate step).
  for (const row of result.reimbursements ?? []) {
    await syncSettlementAfterDepositDelete(supabase, userId, mapTransaction(row));
  }

  if (recordType === "expense") {
    if (result.expense) {
      const deleted = mapExpense(result.expense as Parameters<typeof mapExpense>[0]);
      await syncSettlementAfterExpenseDelete(supabase, userId, {
        id: deleted.id,
        amount: deleted.amount,
        category: deleted.category,
        note: deleted.note ?? "",
        spentAt: deleted.spentAt,
        financialAccountId: deleted.financialAccountId ?? null,
      });
    }
    return;
  }

  if (recordType === "budget") return;

  if (recordType === "savings") {
    const existing = await getSavingsTransactionById(supabase, userId, id);
    if (!existing) throw new Error("Not found");

    const { data: srcRow } = await supabase
      .from("savings_transactions")
      .select("source_record_type, source_record_id")
      .eq("user_id", userId)
      .eq("id", id)
      .maybeSingle();

    await deleteBenefitClaimByLedgerRecord(supabase, userId, "savings", id);
    // A card payment's cash row: undo the whole payment (statement and balance
    // transfers too, in one transaction), which also deletes this row.
    const wasCardPayment = await undoCardPaymentBySavingsTransaction(supabase, userId, id);
    if (!wasCardPayment) {
      await deleteSavingsTransaction(supabase, userId, id);
    }
    await syncSettlementAfterDepositDelete(supabase, userId, existing);
    if (!wasCardPayment) {
      await syncStatementAfterPaymentTransactionDelete(supabase, userId, id, existing.amount);
    }

    if (
      srcRow?.source_record_type === "other_loan" &&
      srcRow.source_record_id &&
      existing.kind === "deposit"
    ) {
      const adj = await restoreOtherLoanDrawDown(
        supabase,
        userId,
        String(srcRow.source_record_id),
        Math.abs(existing.amount)
      );
      if (!adj.ok) {
        console.error("[tx-actions] savings delete draw-down restore failed", {
          transactionId: id,
          error: adj.error,
        });
      }
    }
    return;
  }

}

export async function reimburseTransactionWithLedger(
  supabase: SupabaseClient,
  userId: string,
  input: {
    recordType: TransactionRecordType;
    id: string;
    amount: number;
    financialAccountId?: string;
    note?: string;
    incomeCategoryId?: string;
    benefitId?: string;
    /** Date the claim counts toward a benefit's cycle (YYYY-MM-DD). Defaults to the source's own date — often not the day the reimbursement is actually processed. */
    benefitClaimDate?: string;
    /** Credit card statement this reimbursement should also pay down (e.g. a refund posted directly to the card). */
    statementId?: string;
    /** Idempotency key: a retry with the same key records the reimbursement once. */
    clientRequestId?: string | null;
  }
): Promise<{ recordType: "savings" | "budget"; item: unknown }> {
  const { recordType, id, amount } = input;
  if (!(amount > 0)) throw new Error("Valid amount required");

  if (input.statementId) {
    const { outstanding } = await previewStatementOutstanding(supabase, userId, input.statementId);
    if (amount > outstanding + 0.01) {
      throw new Error(`Reimbursement amount exceeds statement outstanding balance (${outstanding})`);
    }
  }

  const incomeCategory = input.incomeCategoryId
    ? await verifyIncomeCategory(supabase, userId, input.incomeCategoryId)
    : await findIncomeCategoryBySlug(supabase, userId, "reimbursement");
  if (input.incomeCategoryId && !incomeCategory) {
    throw new Error("Invalid income category");
  }
  const category = incomeCategory?.name ?? "Reimbursement";
  const incomeCategoryId = incomeCategory?.id ?? null;

  const benefit = input.benefitId ? await verifyBenefit(supabase, userId, input.benefitId) : null;
  if (input.benefitId && !benefit) {
    throw new Error("Invalid benefit");
  }

  let defaultFinancialAccountId: string | null = null;
  let sourceMeta: {
    id: string;
    amount: number;
    note: string;
    whenIso: string;
  } | null = null;

  if (recordType === "expense") {
    const { data, error } = await supabase
      .from("expenses")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Not found");
    const exp = mapExpense(data);
    defaultFinancialAccountId = exp.financialAccountId ?? null;
    const spentAt = String(exp.spentAt ?? "").slice(0, 10);
    sourceMeta = {
      id: exp.id,
      amount: exp.amount,
      note: exp.note ?? "",
      whenIso: spentAt
        ? sgtSpentAtToIso(spentAt, exp.spentTime ?? "00:00:00")
        : exp.createdAt,
    };
  } else if (recordType === "budget") {
    const tx = await getBudgetTransactionById(supabase, userId, id);
    if (!tx) throw new Error("Not found");
    defaultFinancialAccountId = tx.financialAccountId;
    sourceMeta = {
      id: tx.id,
      amount: tx.amount,
      note: tx.note ?? "",
      whenIso: sgtSpentAtToIso(tx.spentAt, tx.spentTime ?? "00:00:00"),
    };
  } else {
    const data = await getSavingsTransactionById(supabase, userId, id);
    if (!data) throw new Error("Not found");
    if (data.accountId) {
      const { data: fa, error: faErr } = await supabase
        .from("financial_accounts")
        .select("id")
        .eq("user_id", userId)
        .eq("savings_account_id", data.accountId)
        .maybeSingle();
      if (faErr) throw new Error(faErr.message);
      defaultFinancialAccountId = fa?.id ? String(fa.id) : null;
    }
    sourceMeta = {
      id,
      amount: Math.abs(data.amount),
      note: data.note ?? "",
      whenIso: data.occurredAt,
    };
  }

  const financialAccountId = input.financialAccountId ?? defaultFinancialAccountId;
  if (!financialAccountId) throw new Error("No target account available");

  const account = await loadFinancialAccount(supabase, userId, financialAccountId);
  if (!account) throw new Error("Invalid account");

  if (recordType === "expense" || recordType === "budget") {
    await applyReimbursementBudgetImpact(supabase, userId, recordType, id, amount);
  }

  const nowIso = new Date().toISOString();
  const note =
    typeof input.note === "string" && input.note.trim()
      ? input.note.trim()
      : sourceMeta
        ? formatReimbursementNote(sourceMeta)
        : "Reimbursement";

  // The cash deposit or card credit row and the benefit claim are written in
  // one database transaction, and a retry with the same clientRequestId
  // records the reimbursement once (DATA-07).
  const recorded = await callLedgerRpc<{
    record_type: "savings" | "budget";
    item: Record<string, unknown>;
    replayed: boolean;
  }>(
    supabase,
    "reimbursement_record",
    {
      p_user_id: userId,
      p_source_type: recordType,
      p_source_id: id,
      p_amount: amount,
      p_ledger:
        account.accountType === "cash" && account.savingsAccountId
          ? {
              type: "savings",
              account_id: account.savingsAccountId,
              occurred_at: nowIso,
              note,
              income_category_id: incomeCategoryId,
            }
          : {
              type: "budget",
              row: {
                financial_account_id: account.id,
                ledger: account.name,
                category,
                subcategory: "",
                currency: "SGD",
                recorder: "",
                spent_at: sgtTodayYmd(),
                spent_time: sgtNowTimeHms(),
                tag: "",
                note,
                import_batch_id: null,
                budget_line_id: null,
              },
            },
      p_benefit: benefit
        ? {
            benefit_id: benefit.id,
            claimed_at:
              input.benefitClaimDate ||
              (sourceMeta ? sourceMeta.whenIso.slice(0, 10) : sgtTodayYmd()),
            note,
          }
        : null,
      p_client_request_id: input.clientRequestId ?? null,
    },
    REIMBURSEMENT_MIGRATION
  );

  const result: { recordType: "savings" | "budget"; item: unknown } = {
    recordType: recorded.record_type,
    item:
      recorded.record_type === "savings"
        ? mapTransaction(recorded.item)
        : mapBudgetTransaction(recorded.item),
  };
  const ledgerId = String(recorded.item.id);

  if (recorded.replayed) {
    console.info("[tx-actions] reimbursement replayed (idempotency key)", {
      recordType,
      id,
      ledgerRecordType: result.recordType,
    });
    return result;
  }

  if (input.statementId) {
    try {
      await applyReimbursementCreditToStatement(
        supabase,
        userId,
        input.statementId,
        amount,
        { recordType: result.recordType, recordId: ledgerId },
        note
      );
    } catch (e) {
      // Take the reimbursement back out, so it isn't left half-recorded.
      await deleteTransactionWithLedger(supabase, userId, result.recordType, ledgerId).catch((undoErr) =>
        console.error("[tx-actions] reimbursement undo failed", {
          ledgerRecordType: result.recordType,
          ledgerId,
          error: undoErr instanceof Error ? undoErr.message : String(undoErr),
        })
      );
      throw e;
    }
  }

  console.info("[tx-actions] reimbursement complete", {
    recordType,
    id,
    ledgerRecordType: result.recordType,
    statementId: input.statementId,
  });

  return result;
}
