"use client";

import { useState } from "react";
import { canMoveToNextMonth, isMovedToNextMonth, nextBudgetMonth } from "@/lib/expenses/budget-month";
import type { ExpenseWithReimbursement } from "@/lib/expenses/budget-summary";

/** Moves an expense to next month's budget (true) or back to its own month (false). */
export type MoveExpense = (id: string, nextMonth: boolean) => Promise<void>;

/** "Jan" for "2027-01". */
export function shortMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short" });
}

/** Says where a moved expense counts, or where it came from. Nothing for other expenses. */
export function BudgetMonthTag({
  expense,
  movedOut,
}: {
  expense: ExpenseWithReimbursement;
  movedOut: boolean;
}) {
  if (!isMovedToNextMonth(expense)) return null;
  return (
    <span className="tag t-soon">
      {movedOut
        ? `Counted in ${shortMonth(nextBudgetMonth(expense.spentAt))}`
        : `From ${shortMonth(expense.spentAt.slice(0, 7))}`}
    </span>
  );
}

export function MoveMonthButton({
  expense,
  onMove,
}: {
  expense: ExpenseWithReimbursement;
  onMove: MoveExpense;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const moved = isMovedToNextMonth(expense);
  if (!moved && !canMoveToNextMonth(expense)) return null;

  const move = async () => {
    setBusy(true);
    setError("");
    try {
      await onMove(expense.id, !moved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't move this expense");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn ghost sm"
        disabled={busy}
        title={
          moved
            ? `Count this in ${shortMonth(expense.spentAt.slice(0, 7))} again`
            : `Count this in ${shortMonth(nextBudgetMonth(expense.spentAt))}'s budget. Its date stays the same.`
        }
        onClick={() => void move()}
      >
        {busy ? "Moving…" : moved ? "Undo" : "Move to next month"}
      </button>
      {error ? (
        <span className="note neg" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}
