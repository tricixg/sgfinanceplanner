"use client";

import { useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import type { CategoryBudgetSummary } from "@/lib/expenses/budget-summary";
import { fmt2 } from "@/lib/finance/helpers";
import {
  BudgetMonthTag,
  MoveMonthButton,
  type MoveExpense,
} from "@/components/expenses/BudgetMonthControls";
import { PayFromAccountSelect } from "@/components/expenses/PayFromAccountSelect";
import { PaymentChannelSelect } from "@/components/expenses/PaymentChannelSelect";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import { expenseEntrySourceLabel } from "@/lib/expenses/entry-source";
import type { FinancialAccount } from "@/lib/transactions/types";
import { DecimalTextInput } from "@/components/DecimalInput";
import { sgtNowInputDateTime } from "@/lib/time/sgt";
import { reimbursementStatus } from "@/lib/transactions/reimburse-totals";

type Props = {
  category: CategoryBudgetSummary;
  financialAccounts?: FinancialAccount[];
  onAddExpense: (payload: {
    budgetLineId: string;
    amount: number;
    spentAt: string;
    spentTime?: string;
    note: string;
    financialAccountId?: string;
    paymentChannel?: PaymentChannel;
  }) => Promise<void>;
  onDeleteExpense: (id: string) => Promise<void>;
  onMoveExpense: MoveExpense;
};

export function ZeroBudgetCategoryItem({
  category,
  financialAccounts,
  onAddExpense,
  onDeleteExpense,
  onMoveExpense,
}: Props) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    setDeleting(true);
    try {
      await onDeleteExpense(pendingDeleteId);
    } finally {
      setDeleting(false);
      setPendingDeleteId(null);
    }
  };
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [spentAtInput, setSpentAtInput] = useState(sgtNowInputDateTime());
  const [financialAccountId, setFinancialAccountId] = useState("");
  const [paymentChannel, setPaymentChannel] = useState<PaymentChannel | null>(null);
  const paysByCard =
    financialAccounts?.find((a) => a.id === financialAccountId)?.accountType === "credit_card";
  const [saving, setSaving] = useState(false);

  const rows = [
    ...[
      ...category.expenses.map((expense) => ({ expense, movedOut: false })),
      ...(category.movedOut ?? []).map((expense) => ({ expense, movedOut: true })),
    ].map(({ expense: x, movedOut }) => ({
      id: x.id,
      kind: "expense" as const,
      expense: x,
      movedOut,
      source: expenseEntrySourceLabel(x.entrySource),
      date: x.spentAt,
      amount: x.amount,
      note: x.note,
      reimbursedAmount: x.reimbursedAmount,
    })),
    ...category.imports.map((x) => ({
      id: x.id,
      kind: "import" as const,
      date: x.spentAt,
      amount: Math.abs(x.amount),
      note: x.note,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) return;
    setSaving(true);
    try {
      const [spentAt, spentTimeRaw] = spentAtInput.split("T");
      const spentTime = spentTimeRaw ? `${spentTimeRaw}:00` : undefined;
      await onAddExpense({
        budgetLineId: category.budgetLineId,
        amount: amt,
        spentAt,
        spentTime,
        note,
        financialAccountId: financialAccountId || undefined,
        paymentChannel: (paysByCard && paymentChannel) || undefined,
      });
      setPaymentChannel(null);
      setAmount("");
      setNote("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="zero-budget-item">
      <summary className="zero-budget-item-summary">
        <span className="zero-budget-item-name">{category.category || "Unnamed"}</span>
        <span className="zero-budget-item-meta">
          used {category.spent > 0 ? fmt2(category.spent) : "—"}
        </span>
      </summary>
      <div className="zero-budget-item-body">
        <form className="zero-budget-item-add" onSubmit={(e) => void handleSubmit(e)}>
          <input
            type="datetime-local"
            value={spentAtInput}
            onChange={(e) => setSpentAtInput(e.target.value)}
          />
          <DecimalTextInput
            placeholder="Amount"
            value={amount}
            onChange={setAmount}
            required
          />
          <input
            type="text"
            placeholder="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <PayFromAccountSelect
            value={financialAccountId}
            onChange={setFinancialAccountId}
            accounts={financialAccounts}
          />
          {paysByCard ? (
            <label className="zero-budget-item-channel">
              Payment type
              <PaymentChannelSelect value={paymentChannel} onChange={setPaymentChannel} />
            </label>
          ) : null}
          <button type="submit" className="btn ghost sm" disabled={saving}>
            {saving ? "…" : "Add"}
          </button>
        </form>
        {rows.length > 0 ? (
          <ul className="zero-budget-item-txs">
            {rows.map((r) => (
              <li
                key={`${r.kind}-${r.id}`}
                className={r.kind === "expense" && r.movedOut ? "budget-moved-out" : undefined}
              >
                <span className="zero-budget-item-tx-date">{r.date.slice(5)}</span>
                <span className="zero-budget-item-tx-amt">{fmt2(r.amount)}</span>
                {r.note ? <span className="zero-budget-item-tx-note">{r.note}</span> : null}
                {r.kind === "import" ? <span className="tag t-warn">import</span> : null}
                {r.kind === "expense" && r.source !== "manual" ? (
                  <span className="tag t-live">{r.source}</span>
                ) : null}
                {r.kind === "expense" && r.reimbursedAmount > 0 ? (
                  <span
                    className={`tag ${
                      reimbursementStatus(r.amount, r.reimbursedAmount) === "full"
                        ? "t-ok"
                        : "t-soon"
                    }`}
                  >
                    {reimbursementStatus(r.amount, r.reimbursedAmount) === "full"
                      ? "Reimbursed"
                      : `Partial · ${fmt2(r.reimbursedAmount)} of ${fmt2(r.amount)}`}
                  </span>
                ) : null}
                {r.kind === "expense" ? (
                  <>
                    <BudgetMonthTag expense={r.expense} movedOut={r.movedOut} />
                    <MoveMonthButton expense={r.expense} onMove={onMoveExpense} />
                    <button
                      type="button"
                      className="btn ghost sm zero-budget-item-del"
                      onClick={() => setPendingDeleteId(r.id)}
                    >
                      ×
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {pendingDeleteId ? (
        <ConfirmDeleteModal
          message="Delete this expense? This will reverse its calculations and can't be undone."
          busy={deleting}
          onCancel={() => setPendingDeleteId(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </details>
  );
}

export function ZeroBudgetCategoryList({
  categories,
  financialAccounts,
  onAddExpense,
  onDeleteExpense,
  onMoveExpense,
}: {
  categories: CategoryBudgetSummary[];
  financialAccounts?: FinancialAccount[];
  onAddExpense: Props["onAddExpense"];
  onDeleteExpense: Props["onDeleteExpense"];
  onMoveExpense: Props["onMoveExpense"];
}) {
  if (categories.length === 0) return null;

  return (
    <details className="category-budget-zero">
      <summary>
        $0 budget · {categories.length} categor{categories.length === 1 ? "y" : "ies"}
      </summary>
      <div className="zero-budget-list">
        {categories.map((cat) => (
          <ZeroBudgetCategoryItem
            key={cat.budgetLineId}
            category={cat}
            financialAccounts={financialAccounts}
            onAddExpense={onAddExpense}
            onDeleteExpense={onDeleteExpense}
            onMoveExpense={onMoveExpense}
          />
        ))}
      </div>
    </details>
  );
}
