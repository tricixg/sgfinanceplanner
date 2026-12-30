"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import type { UnifiedTransaction } from "@/lib/transactions/types";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useIncomeCategories } from "@/hooks/useIncomeCategories";
import { useBenefits } from "@/hooks/useBenefits";
import { useOutstandingCardStatements } from "@/hooks/useOutstandingCardStatements";
import { isSystemIncomeSlug } from "@/lib/income/types";
import { fmtSigned2, fmt2 } from "@/lib/finance/helpers";
import { fetchJson } from "@/lib/fetch-json";
import { PaymentChannelSelect } from "@/components/expenses/PaymentChannelSelect";
import { DecimalTextInput } from "@/components/DecimalInput";
import { fmtCardDate } from "@/components/credit-cards/card-ui";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import type { DomainEventName } from "@/lib/events/domain-events";
import { useSubmitKey } from "@/hooks/useSubmitKey";
import { useAppData } from "@/hooks/useAppData";
import { budgetLinesForMonth } from "@/lib/finance/budget";
import { isExpenseBudgetType } from "@/lib/expenses/budget-match";
import { transactionCategoryOptions } from "@/lib/transactions/category-options";

/** System categories curated as reimbursement-worthy; any custom category the
 * user adds themselves (via Income Sources) also qualifies automatically —
 * see reimburseCategoryOptions below. */
const REIMBURSE_CATEGORY_SLUGS = [
  "reimbursement",
  "comms",
  "transport-claims",
  "medical-claims",
];

type Props = {
  tx: UnifiedTransaction;
  onClose: () => void;
  onSaved: (msg: string) => void;
};

function toDateInput(tx: UnifiedTransaction): string {
  return tx.spentAt ?? tx.occurredAt?.slice(0, 10) ?? "";
}

function toTimeInput(tx: UnifiedTransaction): string {
  const t = tx.spentTime ?? tx.occurredAt?.slice(11, 16) ?? "";
  return t.slice(0, 5);
}

function eventsForTransactionChange(
  recordType: UnifiedTransaction["recordType"]
): DomainEventName[] {
  if (recordType === "savings") {
    return ["savings:changed", "accounts:changed"];
  }
  if (recordType === "expense") {
    return ["expense:changed", "recurring:changed", "loans:changed", "accounts:changed"];
  }
  return ["expense:changed"];
}

export function TransactionActionModal({ tx, onClose, onSaved }: Props) {
  const { state } = useAppData();
  const { accounts } = useFinancialAccounts();
  const { categories: incomeCategories } = useIncomeCategories(true);
  const { benefits } = useBenefits();
  const { statements: outstandingStatements, loading: statementsLoading } =
    useOutstandingCardStatements();
  const [note, setNote] = useState(tx.note ?? "");
  const [category, setCategory] = useState(tx.category ?? "");
  const [date, setDate] = useState(toDateInput(tx));
  const [time, setTime] = useState(toTimeInput(tx));
  const [amount, setAmount] = useState(String(Math.abs(tx.amount || 0)));
  const [reimburseAmount, setReimburseAmount] = useState(
    String(Math.abs(tx.amount || 0))
  );
  const [financialAccountId, setFinancialAccountId] = useState(
    tx.financialAccountId ?? ""
  );
  const [paymentChannel, setPaymentChannel] = useState(tx.paymentChannel ?? null);
  const [reimburseCategoryId, setReimburseCategoryId] = useState("");
  const [benefitId, setBenefitId] = useState("");
  const [benefitClaimDate, setBenefitClaimDate] = useState(toDateInput(tx));
  const [statementId, setStatementId] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [msg, setMsg] = useState("");
  const reimburseLock = useRef(false);

  const route = `/api/transactions/${tx.recordType}/${tx.id}`;
  const canEditAmount = tx.recordType === "budget";
  const canEditCategory = tx.recordType !== "savings";
  const canEditChannel =
    tx.recordType === "expense" &&
    accounts.find((a) => a.id === tx.financialAccountId)?.accountType === "credit_card";
  const canEditTime = true;
  const canReimburse = true;

  const isIncome = tx.transactionType === "income";
  // Only names that already exist can be picked: the budget for the transaction's
  // month, or income sources for income.
  const allowedCategories = isIncome
    ? incomeCategories.map((c) => c.name)
    : budgetLinesForMonth(state, date.slice(0, 7))
        .filter((b) => isExpenseBudgetType(b.type))
        .map((b) => b.cat);
  const categoryOptions = transactionCategoryOptions(allowedCategories, [
    tx.category ?? "",
    category,
  ]);

  const accountOptions = useMemo(() => accounts, [accounts]);
  const reimburseCategoryOptions = useMemo(
    () =>
      incomeCategories.filter(
        (c) =>
          REIMBURSE_CATEGORY_SLUGS.includes(c.slug) ||
          (!isSystemIncomeSlug(c.slug) && c.countsAsAdditive)
      ),
    [incomeCategories]
  );
  const benefitOptions = useMemo(
    () =>
      benefits.filter(
        (b) => !b.hidden && (!b.incomeCategoryId || b.incomeCategoryId === reimburseCategoryId)
      ),
    [benefits, reimburseCategoryId]
  );
  const statementOptions = useMemo(
    () => outstandingStatements.filter((s) => s.outstandingBalance > 0.01),
    [outstandingStatements]
  );
  const selectedStatement = useMemo(
    () => statementOptions.find((s) => s.id === statementId),
    [statementOptions, statementId]
  );

  useEffect(() => {
    if (!reimburseCategoryId && reimburseCategoryOptions.length) {
      const def =
        reimburseCategoryOptions.find((c) => c.slug === "reimbursement") ??
        reimburseCategoryOptions[0];
      setReimburseCategoryId(def.id);
    }
  }, [reimburseCategoryOptions, reimburseCategoryId]);

  useEffect(() => {
    if (benefitId && !benefitOptions.some((b) => b.id === benefitId)) {
      setBenefitId("");
    }
  }, [benefitId, benefitOptions]);

  useEffect(() => {
    if (statementId && !statementOptions.some((s) => s.id === statementId)) {
      setStatementId("");
    }
  }, [statementId, statementOptions]);

  const saveEdit = async () => {
    setBusy(true);
    setMsg("");
    try {
      const body: Record<string, unknown> = {
        note,
      };
      if (canEditCategory) body.category = category;
      if (canEditChannel && paymentChannel !== (tx.paymentChannel ?? null)) {
        body.paymentChannel = paymentChannel;
      }
      if (canEditAmount) body.amount = Number(amount || 0);

      if (tx.recordType === "savings") {
        if (date) {
          body.occurredAt = `${date}T${time || "00:00"}:00.000Z`;
        }
      } else {
        if (date) body.spentAt = date;
        if (canEditTime && time) body.spentTime = `${time}:00`;
      }

      const { res, data } = await fetchJson<{ error?: string }>(route, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      dispatchDomainEvent(eventsForTransactionChange(tx.recordType));
      onSaved("Transaction updated");
      onClose();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const reimburseKey = useSubmitKey();
  const reimburse = async () => {
    if (reimburseLock.current || busy) {
      console.info("[TransactionActionModal] reimburse skipped — already in flight");
      return;
    }
    reimburseLock.current = true;
    setBusy(true);
    setMsg("");
    try {
      if (
        selectedStatement &&
        Number(reimburseAmount || 0) > selectedStatement.outstandingBalance + 0.01
      ) {
        throw new Error(
          `Amount exceeds statement outstanding (${fmt2(selectedStatement.outstandingBalance)})`
        );
      }
      const payload = {
        amount: Number(reimburseAmount || 0),
        financialAccountId: financialAccountId || undefined,
        incomeCategoryId: reimburseCategoryId || undefined,
        benefitId: benefitId || undefined,
        benefitClaimDate: benefitId ? benefitClaimDate || undefined : undefined,
        statementId: statementId || undefined,
      };
      const { res, data } = await fetchJson<{ error?: string }>(
        `${route}/reimburse`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          // Same key when this reimbursement is re-submitted (retry after a timeout).
          body: JSON.stringify({ ...payload, clientRequestId: reimburseKey.keyFor(payload) }),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Reimburse failed");
      reimburseKey.reset();
      console.info("[TransactionActionModal] reimburse ok", { id: tx.id });
      onClose();
      dispatchDomainEvent(eventsForTransactionChange(tx.recordType));
      if (benefitId) dispatchDomainEvent("benefits:changed");
      if (statementId) dispatchDomainEvent("cards:changed");
      onSaved("Reimbursement recorded");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Reimburse failed";
      console.warn("[TransactionActionModal] reimburse failed", { id: tx.id, message });
      setMsg(message);
    } finally {
      reimburseLock.current = false;
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ error?: string }>(route, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(data.error ?? "Delete failed");
      dispatchDomainEvent(eventsForTransactionChange(tx.recordType));
      onSaved("Transaction deleted");
      onClose();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
      setConfirmingDelete(false);
    }
  };

  return (
    <>
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="card modal-panel" style={{ maxWidth: 680 }}>
        <h3>Manage transaction</h3>
        <p className="note">
          {tx.date} {tx.time || "—"} · {tx.typeLabel} · {fmtSigned2(tx.amount)}
        </p>
        <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0 }}>
          <label>
            Note
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {canEditCategory ? (
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Uncategorized</option>
                {categoryOptions.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.known || isIncome || !allowedCategories.length
                      ? c.value
                      : `${c.value} (not in budget)`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {canEditChannel ? (
            <label>
              Payment type (for reward caps)
              <PaymentChannelSelect value={paymentChannel} onChange={setPaymentChannel} />
            </label>
          ) : null}
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Time
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          {canEditAmount ? (
            <label>
              Amount
              <DecimalTextInput value={amount} onChange={setAmount} />
            </label>
          ) : null}
          {canReimburse ? (
            <>
              <hr />
              <label>
                Reimburse amount
                <DecimalTextInput
                  value={reimburseAmount}
                  onChange={setReimburseAmount}
                />
              </label>
              <label>
                Credit account
                <select
                  value={financialAccountId}
                  onChange={(e) => setFinancialAccountId(e.target.value)}
                >
                  <option value="">Default original account</option>
                  {accountOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              {reimburseCategoryOptions.length ? (
                <label>
                  Reimburse category
                  <select
                    value={reimburseCategoryId}
                    onChange={(e) => setReimburseCategoryId(e.target.value)}
                  >
                    {reimburseCategoryOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {benefitOptions.length ? (
                <label>
                  Apply to benefit
                  <select
                    value={benefitId}
                    onChange={(e) => setBenefitId(e.target.value)}
                  >
                    <option value="">— None —</option>
                    {benefitOptions.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.remaining == null ? "no limit" : `${fmt2(b.remaining)} left`})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {benefitId ? (
                <label>
                  Claim date (counts toward the benefit&apos;s cycle)
                  <input
                    type="date"
                    value={benefitClaimDate}
                    onChange={(e) => setBenefitClaimDate(e.target.value)}
                  />
                </label>
              ) : null}
              {statementOptions.length || statementsLoading ? (
                <label>
                  Apply to statement
                  <select
                    value={statementId}
                    onChange={(e) => setStatementId(e.target.value)}
                    disabled={statementsLoading && !statementOptions.length}
                  >
                    <option value="">
                      {statementsLoading && !statementOptions.length ? "Loading…" : "— None —"}
                    </option>
                    {statementOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.cardName} · stmt {fmtCardDate(s.statementCloseDate)} · outstanding {fmt2(s.outstandingBalance)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </>
          ) : null}
        </fieldset>
        {msg ? <p className="note" style={{ color: "var(--rust)" }}>{msg}</p> : null}
        <div className="toolbar">
          <button type="button" className="btn ghost sm" onClick={onClose} disabled={busy}>
            Close
          </button>
          <button type="button" className="btn del sm" onClick={() => setConfirmingDelete(true)} disabled={busy}>
            Delete
          </button>
          <button type="button" className="btn ghost sm" onClick={() => void reimburse()} disabled={busy}>
            {busy ? "Working…" : "Reimburse"}
          </button>
          <button type="button" className="btn sm" onClick={() => void saveEdit()} disabled={busy}>
            Save
          </button>
        </div>
      </div>
    </div>
    {confirmingDelete ? (
      <ConfirmDeleteModal
        message="Delete this transaction and reverse calculations? This can't be undone."
        busy={busy}
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => void remove()}
      />
    ) : null}
    </>
  );
}
