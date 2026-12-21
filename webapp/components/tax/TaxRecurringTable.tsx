"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fetchJson } from "@/lib/fetch-json";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { useTax } from "@/hooks/useTax";
import { useAppData } from "@/hooks/useAppData";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { budgetLinesForMonth } from "@/lib/finance/budget";
import { fmt2 } from "@/lib/finance/helpers";
import { formatDeductionDayLabel } from "@/lib/recurring/prefill";
import { isInstalmentPaid, taxRowsForMonth } from "@/lib/tax/calc";
import { notifyError, errorMessage } from "@/lib/ui/notify";
import { TaxPaymentForm } from "@/components/tax/TaxPaymentForm";
import { defaultMarkedPaidOn, setInstalmentMarkedPaid } from "@/components/tax/mark-paid";

/** Income tax instalments due in `ym` — GIRO deductions are logged here. */
export function TaxRecurringTable({
  enabled,
  ym,
  onCounts,
}: {
  enabled: boolean;
  ym: string;
  /** Instalments due this month and how many are paid, for the page's totals. */
  onCounts?: (counts: { items: number; paid: number }) => void;
}) {
  const tax = useTax(enabled);
  const { state } = useAppData();
  const { accounts } = useFinancialAccounts();
  const [payingId, setPayingId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const rows = useMemo(() => taxRowsForMonth(tax.assessments, ym), [tax.assessments, ym]);
  const items = rows.length;
  const paidCount = rows.filter(isInstalmentPaid).length;
  useEffect(() => {
    onCounts?.({ items, paid: paidCount });
  }, [onCounts, items, paidCount]);

  const categories = useMemo(() => {
    const names = budgetLinesForMonth(state, ym)
      .filter((b) => b.type === "fixed" || b.type === "spend")
      .map((b) => b.cat)
      .filter(Boolean);
    return [...new Set(names)];
  }, [state, ym]);
  const accountName = (id: string | null) =>
    id ? accounts.find((a) => a.id === id)?.name ?? "—" : "—";

  const undo = async (expenseId: string) => {
    setUndoingId(expenseId);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/expenses/${expenseId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to undo payment");
      console.info("[TaxRecurringTable] payment deleted", { expenseId });
      dispatchDomainEvent(["expense:changed", "tax:changed", "recurring:changed", "accounts:changed"]);
    } catch (e) {
      notifyError(errorMessage(e, "Failed to undo payment"));
    } finally {
      setUndoingId(null);
    }
  };

  const toggleMark = async (id: string, paidOn: string | null) => {
    setUndoingId(id);
    try {
      await setInstalmentMarkedPaid(id, paidOn);
    } catch (e) {
      notifyError(errorMessage(e, "Failed to update"));
    } finally {
      setUndoingId(null);
    }
  };

  const total = rows.reduce((s, r) => s + r.amount, 0);
  const colSpan = 8;

  return (
    <>
      <div className="section-head" style={{ marginTop: 24 }}>
        <h2>Income Tax</h2>
        <Link className="btn ghost sm" href="/tax">
          Tax tracker
        </Link>
      </div>
      {tax.loadError ? (
        <p className="note">{tax.loadError}</p>
      ) : tax.loading && tax.assessments.length === 0 ? (
        <p className="loading">Loading tax instalments…</p>
      ) : rows.length === 0 ? (
        <p className="note">
          No income tax due this month. Add a Year of Assessment and its GIRO plan on the{" "}
          <Link href="/tax">Income Tax</Link> page.
        </p>
      ) : (
        <div className="card table-scroll">
          <table className="recurring-table">
            <thead>
              <tr>
                <th>Year</th>
                <th>Instalment</th>
                <th className="num">Amount</th>
                <th>Category</th>
                <th>Due</th>
                <th>Pay from</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const paying = payingId === r.instalmentId;
                const expenseId = r.payment?.expenseId ?? null;
                return (
                  <Fragment key={r.instalmentId}>
                    <tr>
                      <td>YA {r.yearOfAssessment}</td>
                      <td>
                        {r.paymentMethod === "giro" ? "GIRO " : ""}
                        {r.seq} / {r.count}
                      </td>
                      <td className="num">{fmt2(r.amount)}</td>
                      <td>{r.budgetCategory || "—"}</td>
                      <td>{formatDeductionDayLabel(r.deductionDay)}</td>
                      <td>{accountName(r.defaultFinancialAccountId)}</td>
                      <td>
                        {r.payment ? (
                          <span className="tag t-live">
                            Paid {r.payment.spentAt.slice(5)}
                            {r.payment.accountName ? ` · ${r.payment.accountName}` : ""}
                          </span>
                        ) : r.markedPaidOn ? (
                          <span className="tag t-live" title="Marked paid, no transaction">
                            Paid {r.markedPaidOn.slice(5)} · marked
                          </span>
                        ) : (
                          <span className="tag t-warn">Unpaid</span>
                        )}
                      </td>
                      <td className="recurring-actions">
                        {expenseId ? (
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={undoingId === expenseId}
                            onClick={() => void undo(expenseId)}
                          >
                            {undoingId === expenseId ? "Undo-ing…" : "Undo"}
                          </button>
                        ) : r.markedPaidOn ? (
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={undoingId === r.instalmentId}
                            onClick={() => void toggleMark(r.instalmentId, null)}
                          >
                            {undoingId === r.instalmentId ? "Undo-ing…" : "Undo"}
                          </button>
                        ) : paying ? null : (
                          <>
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={() => setPayingId(r.instalmentId)}
                            >
                              Record payment
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              title="Paid outside the app: counts as paid, no expense is created"
                              disabled={undoingId === r.instalmentId}
                              onClick={() =>
                                void toggleMark(
                                  r.instalmentId,
                                  defaultMarkedPaidOn(r.dueMonth, r.deductionDay)
                                )
                              }
                            >
                              Mark paid
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                    {paying ? (
                      <tr className="recurring-pay-row">
                        <td colSpan={colSpan}>
                          <TaxPaymentForm
                            row={r}
                            categories={categories}
                            onSuccess={() => setPayingId(null)}
                            onCancel={() => setPayingId(null)}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
            {rows.length > 1 ? (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total</td>
                  <td className="num">{fmt2(total)}</td>
                  <td colSpan={5}></td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </>
  );
}
