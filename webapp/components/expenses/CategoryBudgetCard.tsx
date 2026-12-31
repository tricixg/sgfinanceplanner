"use client";

import { budgetCue } from "@/lib/ui/emoji";
import { CategoryName } from "@/components/ui/CategoryName";
import { useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import type { CategoryBudgetSummary } from "@/lib/expenses/budget-summary";
import { fmt2 } from "@/lib/finance/helpers";
import {
  BudgetMonthTag,
  MoveMonthButton,
  shortMonth,
  type MoveExpense,
} from "@/components/expenses/BudgetMonthControls";
import { PayFromAccountSelect } from "@/components/expenses/PayFromAccountSelect";
import { PaymentChannelSelect } from "@/components/expenses/PaymentChannelSelect";
import { canMoveToNextMonth, isMovedToNextMonth, nextBudgetMonth } from "@/lib/expenses/budget-month";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import { expenseEntrySourceLabel } from "@/lib/expenses/entry-source";
import type { FinancialAccount } from "@/lib/transactions/types";
import { DecimalTextInput } from "@/components/DecimalInput";
import { sgtNowInputDateTime } from "@/lib/time/sgt";
import { reimbursementStatus } from "@/lib/transactions/reimburse-totals";
import { Icon } from "@/components/ui/Icon";

type Props = {
  category: CategoryBudgetSummary;
  /** Month being viewed; `category` holds its figures. */
  ym: string;
  financialAccounts?: FinancialAccount[];
  compact?: boolean;
  onAddExpense: (payload: {
    budgetLineId: string;
    amount: number;
    spentAt: string;
    spentTime?: string;
    note: string;
    financialAccountId?: string;
    paymentChannel?: PaymentChannel;
    countNextMonth?: boolean;
  }) => Promise<void>;
  onDeleteExpense: (id: string) => Promise<void>;
  onMoveExpense: MoveExpense;
};

function progressPct(spent: number, allocated: number): number {
  if (allocated <= 0) return spent > 0 ? 100 : 0;
  return Math.min(100, (spent / allocated) * 100);
}

export function CategoryBudgetCard({
  category,
  ym,
  financialAccounts,
  compact = false,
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
  const [countNextMonth, setCountNextMonth] = useState(false);
  const [saving, setSaving] = useState(false);
  // The entry form is tucked away until needed, so a month of categories stays scannable.
  const [adding, setAdding] = useState(false);

  const over = category.allocated > 0 && category.spent > category.allocated;
  const cue = budgetCue(category.spent, category.allocated, category.lineType);
  const pct = progressPct(category.spent, category.allocated);

  // Offered only when this entry would take the month being viewed over budget.
  const newSpentAt = spentAtInput.slice(0, 10);
  const wouldExceed =
    category.allocated > 0 &&
    newSpentAt.slice(0, 7) === ym &&
    parseFloat(amount) > 0 &&
    // Half a cent of slack: these are sums of decimals.
    category.spent + parseFloat(amount) > category.allocated + 0.005;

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
        countNextMonth: (wouldExceed && countNextMonth) || undefined,
      });
      setCountNextMonth(false);
      setPaymentChannel(null);
      setAmount("");
      setNote("");
      console.info("[CategoryBudgetCard] expense added", {
        budgetLineId: category.budgetLineId,
      });
    } finally {
      setSaving(false);
    }
  };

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

  // Short lists stay visible; long ones start folded so the month fits on a screen.
  const [entriesOpen, setEntriesOpen] = useState(rows.length <= 4);
  const canMoveAny = category.expenses.some((x) => canMoveToNextMonth(x) && !isMovedToNextMonth(x));

  return (
    <div className={`card category-budget-card ${compact ? "category-budget-card--compact" : ""}`}>
      <div className="category-budget-head">
        <div>
          <h3 className="category-budget-title">
            <CategoryName name={category.category || "Unnamed"} />
          </h3>
          <span className={`tag ${category.lineType === "fixed" ? "t-soon" : "t-ok"}`}>
            {category.lineType}
          </span>
          {cue ? (
            <span className={`status-pill budget-cue ${cue.tone}`}>
              <span aria-hidden="true">{cue.emoji}</span> {cue.label}
            </span>
          ) : null}
        </div>
        <div className="category-budget-stats">
          <span>
            <span className="lbl">Allocated</span> {fmt2(category.allocated)}
          </span>
          <span>
            <span className="lbl">Used (month)</span> {fmt2(category.spent)}
          </span>
          <span className={category.remaining < 0 ? "neg" : ""}>
            <span className="lbl">Remaining</span> {fmt2(category.remaining)}
          </span>
        </div>
      </div>

      {category.allocated > 0 ? (
        <div className="category-budget-progress-wrap">
          <div
            className={`category-budget-progress ${over ? "category-budget-progress--over" : ""}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}

      {over && canMoveAny ? (
        <p className="note category-budget-over">
          <span>
            <b className="neg">{fmt2(category.spent - category.allocated)} over.</b> Move an item to
            next month?
          </span>
          {!entriesOpen ? (
            <button type="button" className="btn ghost sm" onClick={() => setEntriesOpen(true)}>
              Choose an item
            </button>
          ) : null}
        </p>
      ) : null}

      {!adding ? (
        <button
          type="button"
          className="btn ghost sm category-budget-add-toggle"
          onClick={() => {
            // Stamp the entry with the moment the form is opened, not when the page loaded.
            setSpentAtInput(sgtNowInputDateTime());
            setAdding(true);
          }}
        >
          <Icon name="plus" size={14} />
          Add expense
        </button>
      ) : null}

      <form
        className="category-budget-add"
        hidden={!adding}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <label>
          Date & time
          <input
            type="datetime-local"
            value={spentAtInput}
            onChange={(e) => setSpentAtInput(e.target.value)}
          />
        </label>
        <label>
          Amount
          <DecimalTextInput
            value={amount}
            onChange={setAmount}
            required
          />
        </label>
        {!compact ? (
          <label>
            Note
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        ) : null}
        <label>
          Pay from
          <PayFromAccountSelect
            value={financialAccountId}
            onChange={setFinancialAccountId}
            accounts={financialAccounts}
          />
        </label>
        {paysByCard ? (
          <label>
            Payment type
            <PaymentChannelSelect value={paymentChannel} onChange={setPaymentChannel} />
          </label>
        ) : null}
        {wouldExceed ? (
          <label className="category-budget-add-next">
            <input
              type="checkbox"
              checked={countNextMonth}
              onChange={(e) => setCountNextMonth(e.target.checked)}
            />
            Count towards next month’s budget ({shortMonth(nextBudgetMonth(newSpentAt))})
          </label>
        ) : null}
        <div className="category-budget-add-actions">
          <button type="submit" className="btn sm" disabled={saving}>
            {saving ? "Adding…" : "Add"}
          </button>
          <button
            type="button"
            className="btn ghost sm"
            disabled={saving}
            onClick={() => setAdding(false)}
          >
            Done
          </button>
        </div>
      </form>

      {rows.length > 0 ? (
        <details
          className="category-budget-entries"
          open={entriesOpen}
          onToggle={(e) => setEntriesOpen(e.currentTarget.open)}
        >
          <summary>
            {rows.length} {rows.length === 1 ? "entry" : "entries"} this month
          </summary>
        <div className="table-scroll category-budget-table-scroll">
        <table className="category-budget-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Source</th>
              <th>Note</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={`${r.kind}-${r.id}`}
                className={r.kind === "expense" && r.movedOut ? "budget-moved-out" : undefined}
              >
                <td>{r.date}</td>
                <td>
                  <span
                    className={`tag ${
                      r.kind === "import" ? "t-warn" : r.source === "telegram" ? "t-live" : ""
                    }`}
                  >
                    {r.kind === "import" ? "import" : r.source}
                  </span>
                </td>
                <td>
                  {r.note || "—"}
                  {r.kind === "expense" ? (
                    <>
                      {" "}
                      <BudgetMonthTag expense={r.expense} movedOut={r.movedOut} />
                    </>
                  ) : null}
                  {r.kind === "expense" && r.reimbursedAmount > 0 ? (
                    <>
                      {" "}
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
                    </>
                  ) : null}
                </td>
                <td className="num">{fmt2(r.amount)}</td>
                <td>
                  {r.kind === "expense" ? (
                    <div className="category-budget-row-actions">
                      <MoveMonthButton expense={r.expense} onMove={onMoveExpense} />
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setPendingDeleteId(r.id)}
                      >
                        Delete
                      </button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </details>
      ) : (
        <p className="note category-budget-empty">No spending this month.</p>
      )}
      {pendingDeleteId ? (
        <ConfirmDeleteModal
          message="Delete this expense? This will reverse its calculations and can't be undone."
          busy={deleting}
          onCancel={() => setPendingDeleteId(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </div>
  );
}
