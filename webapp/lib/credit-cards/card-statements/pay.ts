import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFinancialAccount } from "@/lib/expenses/auto-payment";
import { loadCreditCards } from "@/lib/credit-cards/load";
import type { DbCreditCard } from "@/lib/credit-cards/mappers";
import {
  outstandingBalance,
  roundMoney,
  statementCarryIn,
} from "@/lib/cards/interest-accrual";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import { mapCardStatement, type DbCardStatement } from "./mappers";
import { recomputeInterestForStatement } from "./interest";
import { isSupersededStatement } from "./latest";
import { sgtTodayYmd } from "@/lib/time/sgt";

export function cardPaymentNote(cardName: string, closeDate: string): string {
  return `Card payment: ${cardName} (${closeDate})`;
}

type BtRow = {
  id: string;
  outstanding: number;
  amountPaid: number;
  paidAt: string | null;
};

function mapBtRows(
  data: Array<{
    id: string;
    outstanding: number | null;
    amount_paid: number | null;
    paid_at: string | null;
  }>
): BtRow[] {
  return data.map((r) => ({
    id: String(r.id),
    outstanding: Number(r.outstanding ?? 0),
    amountPaid: Number(r.amount_paid ?? 0),
    paidAt: r.paid_at ? String(r.paid_at) : null,
  }));
}

async function loadActiveBtRows(
  supabase: SupabaseClient,
  userId: string,
  creditCardId: string
): Promise<BtRow[]> {
  const { data, error } = await supabase
    .from("other_loans")
    .select("id, outstanding, amount_paid, paid_at")
    .eq("user_id", userId)
    .eq("loan_type", "balance_transfer")
    .eq("source_credit_card_id", creditCardId)
    .is("paid_at", null)
    .gt("outstanding", 0)
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return mapBtRows(data ?? []);
}

/** Split payment between statement (non-BT) and balance-transfer loans — mirrors recordCardStatementPayment. */
export function splitCardPaymentAmount(
  amount: number,
  statementOutstanding: number,
  btOutstanding: number
): { payToNonBt: number; btPayment: number } {
  const btWithinStatement = Math.min(btOutstanding, statementOutstanding);
  const nonBtOutstanding = roundMoney(Math.max(0, statementOutstanding - btWithinStatement));
  const payToNonBt = Math.min(amount, nonBtOutstanding);
  const btPayment = roundMoney(
    Math.min(Math.max(0, amount - payToNonBt), btWithinStatement)
  );
  return { payToNonBt, btPayment };
}

/** Amount taken off one balance-transfer loan by a payment or credit. Stored with
 * the payment (card_statement_payments.bt_allocations) so undo reverses exactly this. */
export type BtAllocation = { loanId: string; amount: number };

/** Spread `btPayment` over the card's BT loans in order (earliest due first), never
 * more than a loan still owes — the same order the payment always used. */
export function planBtAllocations(
  btRows: ReadonlyArray<{ id: string; outstanding: number }>,
  btPayment: number
): BtAllocation[] {
  const out: BtAllocation[] = [];
  let remaining = roundMoney(btPayment);
  for (const bt of btRows) {
    if (remaining <= 0) break;
    const apply = roundMoney(Math.min(remaining, Math.max(0, bt.outstanding)));
    if (apply <= 0) continue;
    out.push({ loanId: bt.id, amount: apply });
    remaining = roundMoney(remaining - apply);
  }
  return out;
}

/** How a payment of `amount` splits across the statement and its BT loans. */
export function planCardPayment(
  amount: number,
  statementOutstanding: number,
  btRows: ReadonlyArray<{ id: string; outstanding: number }>
): BtAllocation[] {
  const btOutstanding = btRows.reduce((sum, r) => sum + Math.max(0, r.outstanding), 0);
  const { btPayment } = splitCardPaymentAmount(amount, statementOutstanding, btOutstanding);
  return planBtAllocations(btRows, btPayment);
}

function allocationsToDb(allocs: BtAllocation[]): Array<{ loan_id: string; amount: number }> {
  return allocs.map((a) => ({ loan_id: a.loanId, amount: a.amount }));
}

type StatementOutstandingContext = {
  stmt: DbCardStatement;
  interest: number;
  outstanding: number;
  btRows: BtRow[];
  btOutstanding: number;
};

/** Load a statement (scoped to the card) plus its recomputed interest/outstanding/BT state. */
async function loadStatementOutstandingContext(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  statementId: string
): Promise<StatementOutstandingContext> {
  const { data: row, error } = await supabase
    .from("card_statements")
    .select("*")
    .eq("id", statementId)
    .eq("user_id", userId)
    .eq("credit_card_id", card.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) throw new Error("Statement not found");

  const stmt = mapCardStatement(row);
  const interest = await recomputeInterestForStatement(supabase, userId, card, stmt);
  const outstanding = outstandingBalance({
    carriedForwardIn: statementCarryIn(stmt),
    actualAmount: stmt.actualAmount,
    interestAccrued: interest,
    amountPaid: stmt.amountPaid,
  });

  const btRows = await loadActiveBtRows(supabase, userId, card.id);
  const btOutstanding = btRows.reduce((sum, r) => sum + Math.max(0, r.outstanding), 0);

  return { stmt, interest, outstanding, btRows, btOutstanding };
}

/** Resolve a statement's owning card from its id alone (no card already in hand). */
async function resolveCardForStatement(
  supabase: SupabaseClient,
  userId: string,
  statementId: string
): Promise<DbCreditCard> {
  const { data: row, error } = await supabase
    .from("card_statements")
    .select("credit_card_id")
    .eq("id", statementId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Statement not found");

  const cards = await loadCreditCards(supabase, userId);
  const card = cards.find((c) => c.id === row.credit_card_id);
  if (!card) throw new Error("Card not found");
  return card;
}

/** Reject a statement that a newer closed statement of the same card has superseded. */
async function assertStatementNotSuperseded(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  statementId: string
): Promise<void> {
  const { data, error } = await supabase
    .from("card_statements")
    .select("id, statement_close_date")
    .eq("user_id", userId)
    .eq("credit_card_id", card.id);
  if (error) throw new Error(error.message);
  const rows = (data ?? []).map((r) => ({
    id: String(r.id),
    statementCloseDate: String(r.statement_close_date),
  }));
  const target = rows.find((r) => r.id === statementId);
  if (!target) throw new Error("Statement not found");
  if (isSupersededStatement(rows, sgtTodayYmd(), target.statementCloseDate)) {
    throw new Error("Statement has been superseded by a newer statement");
  }
}

/** Read-only preview of a statement's outstanding balance, for validating before a mutation. */
export async function previewStatementOutstanding(
  supabase: SupabaseClient,
  userId: string,
  statementId: string
): Promise<{ card: DbCreditCard; outstanding: number }> {
  const card = await resolveCardForStatement(supabase, userId, statementId);
  await assertStatementNotSuperseded(supabase, userId, card, statementId);
  const ctx = await loadStatementOutstandingContext(supabase, userId, card, statementId);
  return { card, outstanding: roundMoney(ctx.outstanding) };
}

/** Migration that adds the card payment functions (card_statement_pay & co). */
export const CARD_PAYMENT_MIGRATION = "096_card_statement_payments.sql";

type StatementRpcResult = {
  payment?: Record<string, unknown>;
  credit?: Record<string, unknown>;
  statement: Record<string, unknown>;
  replayed?: boolean;
};

/**
 * Pays a statement in one database transaction (card_statement_pay): cash
 * withdrawal, balance-transfer loans, statement and the payment row with its
 * split. Nothing is written if any step fails. The same clientRequestId again
 * returns the first payment (replayed) instead of paying twice.
 */
export async function payCardStatementRpc(
  supabase: SupabaseClient,
  input: {
    userId: string;
    statementId: string;
    amount: number;
    financialAccountId: string;
    interestAccrued: number;
    btAllocations: BtAllocation[];
    expectedAmountPaid?: number | null;
    note?: string;
    occurredAt?: string;
    clientRequestId?: string | null;
  }
): Promise<{ paymentId: string; statement: DbCardStatement; replayed: boolean }> {
  const res = await callLedgerRpc<StatementRpcResult>(
    supabase,
    "card_statement_pay",
    {
      p_user_id: input.userId,
      p_statement_id: input.statementId,
      p_amount: input.amount,
      p_financial_account_id: input.financialAccountId,
      p_interest_accrued: input.interestAccrued,
      p_bt_allocations: allocationsToDb(input.btAllocations),
      p_expected_amount_paid: input.expectedAmountPaid ?? null,
      p_note: input.note ?? "",
      p_occurred_at: input.occurredAt ?? null,
      p_client_request_id: input.clientRequestId ?? null,
    },
    CARD_PAYMENT_MIGRATION
  );
  return {
    paymentId: String(res.payment?.id),
    statement: mapCardStatement(res.statement),
    replayed: Boolean(res.replayed),
  };
}

/** Undoes one payment exactly as recorded (card_statement_undo_payment). Without a
 * paymentId, the latest payment still in place. An already-undone payment is a no-op. */
export async function undoCardPaymentRpc(
  supabase: SupabaseClient,
  input: {
    userId: string;
    statementId: string;
    paymentId?: string | null;
    interestAccrued?: number | null;
  }
): Promise<{ statement: DbCardStatement; replayed: boolean }> {
  const res = await callLedgerRpc<StatementRpcResult>(
    supabase,
    "card_statement_undo_payment",
    {
      p_user_id: input.userId,
      p_statement_id: input.statementId,
      p_payment_id: input.paymentId ?? null,
      p_interest_accrued: input.interestAccrued ?? null,
    },
    CARD_PAYMENT_MIGRATION
  );
  return { statement: mapCardStatement(res.statement), replayed: Boolean(res.replayed) };
}

/** Applies a reimbursement credit and records it with its split, in one transaction. */
export async function applyCardCreditRpc(
  supabase: SupabaseClient,
  input: {
    userId: string;
    statementId: string;
    amount: number;
    interestAccrued: number;
    btAllocations: BtAllocation[];
    expectedAmountPaid?: number | null;
    note?: string;
    source?: { recordType: "savings" | "budget"; recordId: string } | null;
  }
): Promise<{ creditId: string; statement: DbCardStatement }> {
  const res = await callLedgerRpc<StatementRpcResult>(
    supabase,
    "card_statement_apply_credit",
    {
      p_user_id: input.userId,
      p_statement_id: input.statementId,
      p_amount: input.amount,
      p_interest_accrued: input.interestAccrued,
      p_bt_allocations: allocationsToDb(input.btAllocations),
      p_expected_amount_paid: input.expectedAmountPaid ?? null,
      p_note: input.note ?? "",
      p_source_record_type: input.source?.recordType ?? null,
      p_source_record_id: input.source?.recordId ?? null,
    },
    CARD_PAYMENT_MIGRATION
  );
  return { creditId: String(res.credit?.id), statement: mapCardStatement(res.statement) };
}

/** Reverses one reimbursement credit exactly and deletes it. Returns false when it is already gone. */
export async function reverseCardCreditRpc(
  supabase: SupabaseClient,
  input: { userId: string; creditId: string; interestAccrued?: number | null }
): Promise<boolean> {
  const res = await callLedgerRpc<StatementRpcResult | null>(
    supabase,
    "card_statement_reverse_credit",
    {
      p_user_id: input.userId,
      p_credit_id: input.creditId,
      p_interest_accrued: input.interestAccrued ?? null,
    },
    CARD_PAYMENT_MIGRATION
  );
  return res != null;
}

/** Statement scoped to its card, with interest recomputed as of today. */
async function loadStatementWithInterest(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  statementId: string
): Promise<{ stmt: DbCardStatement; interest: number }> {
  const { data: row, error } = await supabase
    .from("card_statements")
    .select("*")
    .eq("id", statementId)
    .eq("user_id", userId)
    .eq("credit_card_id", card.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Statement not found");
  const stmt = mapCardStatement(row);
  const interest = await recomputeInterestForStatement(supabase, userId, card, stmt);
  return { stmt, interest };
}

/** Error text when the undo button refers to a payment that is no longer in place. */
export const PAYMENT_ALREADY_UNDONE = "This payment has already been undone. Refresh to see the latest.";

export async function recordCardStatementPayment(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  statementId: string,
  amount: number,
  financialAccountId: string,
  opts: { clientRequestId?: string | null } = {}
): Promise<DbCardStatement> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Payment amount must be positive");
  }

  // A retry of a payment that already went through: return it instead of
  // re-validating against the now lower outstanding balance.
  if (opts.clientRequestId) {
    const { data: prior, error: priorErr } = await supabase
      .from("card_statement_payments")
      .select("card_statement_id")
      .eq("user_id", userId)
      .eq("client_request_id", opts.clientRequestId)
      .maybeSingle();
    if (priorErr) throw new Error(priorErr.message);
    if (prior) {
      if (String(prior.card_statement_id) !== statementId) {
        throw new Error("Request key already used for another statement");
      }
      const { stmt } = await loadStatementWithInterest(supabase, userId, card, statementId);
      console.info("[card-statements] payment replayed", { statementId });
      return stmt;
    }
  }

  const ctx = await loadStatementOutstandingContext(supabase, userId, card, statementId);
  const maxPayable = roundMoney(ctx.outstanding);
  if (amount > maxPayable + 0.01) {
    throw new Error(`Payment exceeds outstanding balance (${maxPayable})`);
  }

  const account = await loadFinancialAccount(supabase, userId, financialAccountId);
  if (!account?.savingsAccountId || account.accountType !== "cash") {
    throw new Error("Payment must come from a cash account");
  }

  const { data: savingsRow, error: savingsErr } = await supabase
    .from("user_savings_accounts")
    .select("balance")
    .eq("id", account.savingsAccountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (savingsErr) throw new Error(savingsErr.message);
  if (!savingsRow) throw new Error("Cash account not found");

  const cashAvailable = roundMoney(Number(savingsRow.balance ?? 0));
  if (amount > cashAvailable + 0.01) {
    throw new Error(
      `Insufficient balance in ${account.name}. Available ${cashAvailable.toFixed(2)}, payment ${roundMoney(amount).toFixed(2)}.`
    );
  }

  const result = await payCardStatementRpc(supabase, {
    userId,
    statementId,
    amount,
    financialAccountId,
    interestAccrued: ctx.interest,
    btAllocations: planCardPayment(amount, ctx.outstanding, ctx.btRows),
    expectedAmountPaid: ctx.stmt.amountPaid,
    note: cardPaymentNote(card.name, ctx.stmt.statementCloseDate),
    occurredAt: new Date().toISOString(),
    clientRequestId: opts.clientRequestId ?? null,
  });

  console.info("[card-statements] payment recorded", {
    statementId,
    fullyPaid: Boolean(result.statement.paidAt),
    replayed: result.replayed,
  });
  return result.statement;
}

/** Apply a reimbursement amount as a payment credit against a statement (no cash moves —
 * the refund was credited directly on the card). Recorded in card_statement_credits, with
 * its balance-transfer split, so deleting the originating reimbursement reverses exactly
 * this credit, independently of any real cash payment already linked to this statement. */
export async function applyReimbursementCreditToStatement(
  supabase: SupabaseClient,
  userId: string,
  statementId: string,
  amount: number,
  source: { recordType: "savings" | "budget"; recordId: string },
  note?: string
): Promise<DbCardStatement> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Payment amount must be positive");
  }

  const card = await resolveCardForStatement(supabase, userId, statementId);
  await assertStatementNotSuperseded(supabase, userId, card, statementId);
  const ctx = await loadStatementOutstandingContext(supabase, userId, card, statementId);
  const maxPayable = roundMoney(ctx.outstanding);
  if (amount > maxPayable + 0.01) {
    throw new Error(`Payment exceeds outstanding balance (${maxPayable})`);
  }

  const { statement } = await applyCardCreditRpc(supabase, {
    userId,
    statementId,
    amount,
    interestAccrued: ctx.interest,
    btAllocations: planCardPayment(amount, ctx.outstanding, ctx.btRows),
    expectedAmountPaid: ctx.stmt.amountPaid,
    note: note ?? "",
    source,
  });

  console.info("[card-statements] reimbursement credit applied", {
    statementId,
    source,
  });

  return statement;
}

/** Reverse any reimbursement credit(s) created from a given ledger row before it's deleted. */
export async function reverseStatementCreditByLedgerRecord(
  supabase: SupabaseClient,
  userId: string,
  recordType: "savings" | "budget",
  recordId: string
): Promise<void> {
  const { data: credits, error } = await supabase
    .from("card_statement_credits")
    .select("id, card_statement_id")
    .eq("user_id", userId)
    .eq("source_record_type", recordType)
    .eq("source_record_id", recordId);
  if (error) throw new Error(error.message);
  if (!credits?.length) return;

  for (const credit of credits) {
    const statementId = String(credit.card_statement_id);
    const card = await resolveCardForStatement(supabase, userId, statementId);
    const { interest } = await loadStatementWithInterest(supabase, userId, card, statementId);
    await reverseCardCreditRpc(supabase, {
      userId,
      creditId: String(credit.id),
      interestAccrued: interest,
    });
  }

  console.info("[card-statements] reimbursement credit(s) reversed", {
    recordType,
    recordId,
    count: credits.length,
  });
}

/**
 * Interest as of today for each card statement credit that came from one of
 * these reimbursement ledger rows, keyed by credit id: what
 * card_statement_reverse_credit needs when a reimbursement is deleted inside a
 * database function (transaction_delete_with_reimbursements, migration 100).
 */
export async function interestForReimbursementCredits(
  supabase: SupabaseClient,
  userId: string,
  ledgerRecords: { recordType: "savings" | "budget"; recordId: string }[]
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (ledgerRecords.length === 0) return out;
  const byStatement = new Map<string, string[]>();
  for (const type of ["savings", "budget"] as const) {
    const ids = ledgerRecords.filter((r) => r.recordType === type).map((r) => r.recordId);
    if (ids.length === 0) continue;
    const { data, error } = await supabase
      .from("card_statement_credits")
      .select("id, card_statement_id")
      .eq("user_id", userId)
      .eq("source_record_type", type)
      .in("source_record_id", ids);
    if (error) throw new Error(error.message);
    for (const c of data ?? []) {
      const sid = String(c.card_statement_id);
      byStatement.set(sid, [...(byStatement.get(sid) ?? []), String(c.id)]);
    }
  }
  for (const [statementId, creditIds] of byStatement) {
    const card = await resolveCardForStatement(supabase, userId, statementId);
    const { interest } = await loadStatementWithInterest(supabase, userId, card, statementId);
    for (const id of creditIds) out[id] = interest;
  }
  return out;
}

/**
 * Undo a statement payment: cash back, the balance-transfer loans back by exactly
 * what the payment took off them, the statement back. `paymentSavingsTransactionId`
 * (the statement's link the user saw) pins which payment; without it, the latest.
 */
export async function undoCardStatementPayment(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  statementId: string,
  opts: { paymentSavingsTransactionId?: string | null } = {}
): Promise<DbCardStatement> {
  const { stmt, interest } = await loadStatementWithInterest(supabase, userId, card, statementId);

  let query = supabase
    .from("card_statement_payments")
    .select("id")
    .eq("user_id", userId)
    .eq("card_statement_id", statementId)
    .is("undone_at", null)
    .not("savings_transaction_id", "is", null);
  if (opts.paymentSavingsTransactionId) {
    query = query.eq("savings_transaction_id", opts.paymentSavingsTransactionId);
  }
  const { data: rows, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const payment = rows?.[0];
  if (!payment) {
    throw new Error(opts.paymentSavingsTransactionId ? PAYMENT_ALREADY_UNDONE : "No payment to undo");
  }

  const result = await undoCardPaymentRpc(supabase, {
    userId,
    statementId: stmt.id,
    paymentId: String(payment.id),
    interestAccrued: interest,
  });
  console.info("[card-statements] payment undone", {
    statementId,
    replayed: result.replayed,
  });
  return result.statement;
}

/**
 * When the cash transaction of a card payment is deleted (e.g. from the
 * Transactions list), undo the whole payment instead — that deletes the
 * transaction too and restores the statement and balance transfers. Returns
 * false when the transaction isn't a recorded card payment.
 */
export async function undoCardPaymentBySavingsTransaction(
  supabase: SupabaseClient,
  userId: string,
  savingsTransactionId: string
): Promise<boolean> {
  const { data: payment, error } = await supabase
    .from("card_statement_payments")
    .select("id, card_statement_id")
    .eq("user_id", userId)
    .eq("savings_transaction_id", savingsTransactionId)
    .is("undone_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!payment) return false;

  const statementId = String(payment.card_statement_id);
  const card = await resolveCardForStatement(supabase, userId, statementId);
  const { interest } = await loadStatementWithInterest(supabase, userId, card, statementId);
  await undoCardPaymentRpc(supabase, {
    userId,
    statementId,
    paymentId: String(payment.id),
    interestAccrued: interest,
  });
  console.info("[card-statements] payment undone via transaction delete", { statementId });
  return true;
}

/** Fallback after deleting a cash transaction that has no card_statement_payments row:
 * brings the statement back if it still links to that transaction. Card payments
 * recorded in card_statement_payments go through undoCardPaymentBySavingsTransaction. */
export async function syncStatementAfterPaymentTransactionDelete(
  supabase: SupabaseClient,
  userId: string,
  deletedSavingsTransactionId: string,
  deletedAmount: number
): Promise<void> {
  if (!Number.isFinite(deletedAmount) || deletedAmount >= 0) return;

  const { data: stmtRow, error: stmtErr } = await supabase
    .from("card_statements")
    .select("*")
    .eq("user_id", userId)
    .eq("payment_savings_transaction_id", deletedSavingsTransactionId)
    .maybeSingle();
  if (stmtErr) throw new Error(stmtErr.message);
  if (!stmtRow) return;

  const stmt = mapCardStatement(stmtRow);
  const cards = await loadCreditCards(supabase, userId);
  const card = cards.find((c) => c.id === stmt.creditCardId);
  if (!card) {
    throw new Error("Card not found for statement");
  }

  const deletedPayment = roundMoney(Math.abs(deletedAmount));
  const newPaid = roundMoney(Math.max(0, stmt.amountPaid - deletedPayment));
  const interest = await recomputeInterestForStatement(supabase, userId, card, stmt);
  const newOutstanding = outstandingBalance({
    carriedForwardIn: statementCarryIn(stmt),
    actualAmount: stmt.actualAmount,
    interestAccrued: interest,
    amountPaid: newPaid,
  });
  const fullyPaid = newOutstanding <= 0;

  const { error: updErr } = await supabase
    .from("card_statements")
    .update({
      amount_paid: newPaid,
      paid_at: fullyPaid ? new Date().toISOString() : null,
      payment_financial_account_id: null,
      payment_savings_transaction_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", stmt.id)
    .eq("user_id", userId);
  if (updErr) throw new Error(updErr.message);

  console.info("[card-statements] synced after payment tx delete", {
    statementId: stmt.id,
    deletedSavingsTransactionId,
    deletedAmount,
  });
}
