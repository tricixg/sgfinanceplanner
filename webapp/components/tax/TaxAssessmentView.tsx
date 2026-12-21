"use client";

import { Fragment, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { fmt2, formatMonthLabel, currentYm } from "@/lib/finance/helpers";
import { formatDeductionDayLabel } from "@/lib/recurring/prefill";
import {
  isInstalmentPaid,
  chargeableIncome,
  computeResidentTax,
  estimatedTaxPayable,
  instalmentsTotal,
  paidTotal,
  roundCents,
  totalDeductions,
  totalIncome,
} from "@/lib/tax/calc";
import type { TaxAssessment, TaxDeductionGroup, TaxDueRow } from "@/lib/tax/types";
import { errorMessage, notifyError } from "@/lib/ui/notify";
import { TaxPaymentForm } from "@/components/tax/TaxPaymentForm";
import { defaultMarkedPaidOn, setInstalmentMarkedPaid } from "@/components/tax/mark-paid";

const GROUP_LABEL: Record<TaxDeductionGroup, string> = {
  expense: "Expenses",
  donation: "Donations",
  relief: "Reliefs",
};

function formatDate(ymd: string | null): string {
  if (!ymd) return "—";
  const d = new Date(`${ymd}T00:00:00`);
  return d.toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" });
}

type Props = {
  assessment: TaxAssessment;
  accountName: (id: string | null) => string;
  /** Expense budget categories for recording payments. */
  categories: string[];
};

export function TaxAssessmentView({ assessment: a, accountName, categories }: Props) {
  const [payingId, setPayingId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const income = totalIncome(a);
  const deductions = totalDeductions(a);
  const chargeable = chargeableIncome(a);
  const computation = computeResidentTax(chargeable, a.yearOfAssessment);
  const estimate = estimatedTaxPayable(a);
  const planTotal = instalmentsTotal(a.instalments);
  const paid = paidTotal(a.instalments);
  const balance = Math.max(0, roundCents(a.taxPayable - paid));
  const nowYm = currentYm();
  const next = a.instalments.find((i) => !isInstalmentPaid(i));
  const paidCount = a.instalments.filter(isInstalmentPaid).length;
  const groups = (["expense", "donation", "relief"] as TaxDeductionGroup[]).filter((g) =>
    a.deductionLines.some((l) => l.group === g)
  );

  const undo = async (expenseId: string) => {
    setUndoingId(expenseId);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/expenses/${expenseId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to undo payment");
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

  return (
    <>
      <div className="grid g3 tax-notice">
        <div className="card tax-box tax-income">
          <div className="tax-box-head">
            <span className="tax-op">+</span>
            <span>Income</span>
            <b className="num">{fmt2(income)}</b>
          </div>
          <table className="tax-lines">
            <tbody>
              {a.incomeLines.length === 0 ? (
                <tr>
                  <td className="note">No income lines</td>
                </tr>
              ) : (
                a.incomeLines.map((l, i) => (
                  <tr key={i}>
                    <td>{l.label || "Income"}</td>
                    <td className="num">{fmt2(l.amount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <p className="note">All income is net after deduction of expenses.</p>
        </div>

        <div className="card tax-box tax-deductions">
          <div className="tax-box-head">
            <span className="tax-op">−</span>
            <span>Deductions</span>
            <b className="num">{fmt2(deductions)}</b>
          </div>
          <table className="tax-lines">
            <tbody>
              {groups.length === 0 ? (
                <tr>
                  <td className="note">No deductions</td>
                </tr>
              ) : (
                groups.map((g) => {
                  const lines = a.deductionLines.filter((l) => l.group === g);
                  return (
                    <Fragment key={g}>
                      <tr className="tax-group">
                        <td>{GROUP_LABEL[g]}</td>
                        <td className="num">{fmt2(totalDeductions(a, g))}</td>
                      </tr>
                      {lines.length > 1 || (lines[0]?.label && lines[0].label !== GROUP_LABEL[g])
                        ? lines.map((l, i) => (
                            <tr key={i} className="tax-sub">
                              <td>{l.label || "—"}</td>
                              <td className="num">{fmt2(l.amount)}</td>
                            </tr>
                          ))
                        : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="card tax-box tax-chargeable">
          <div className="tax-box-head">
            <span className="tax-op">=</span>
            <span>Chargeable income</span>
            <b className="num">{fmt2(chargeable)}</b>
          </div>
          <table className="tax-lines">
            <tbody>
              <tr className="tax-group">
                <td colSpan={2}>Tax computation</td>
              </tr>
              {computation.lines.map((l, i) => (
                <tr key={i} className="tax-sub">
                  <td>{l.label}</td>
                  <td className="num">{fmt2(l.tax)}</td>
                </tr>
              ))}
              {a.rebate > 0 ? (
                <tr className="tax-sub">
                  <td>Less: rebate</td>
                  <td className="num">−{fmt2(a.rebate)}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
          <div className="tax-payable">
            <div className="note">Tax payable{a.dueDate ? ` by ${formatDate(a.dueDate)}` : ""}</div>
            <div className="val">{fmt2(a.taxPayable)}</div>
            {Math.abs(estimate - a.taxPayable) >= 0.01 ? (
              <div className="note">
                Estimated from the lines above: {fmt2(estimate)} — the notice&apos;s figure is used.
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid g3" style={{ margin: "16px 0" }}>
        <div className="stat accent">
          <div className="lbl">Paid</div>
          <div className="val">{fmt2(paid)}</div>
          <div className="note">
            {paidCount} of {a.instalments.length} instalment{a.instalments.length === 1 ? "" : "s"}
          </div>
        </div>
        <div className="stat">
          <div className="lbl">Balance</div>
          <div className="val">{fmt2(balance)}</div>
          <div className="note">of {fmt2(a.taxPayable)} payable</div>
        </div>
        <div className="stat">
          <div className="lbl">Next deduction</div>
          <div className="val">{next ? fmt2(next.amount) : "—"}</div>
          <div className="note">
            {next
              ? `${formatMonthLabel(next.dueMonth)}${a.deductionDay ? ` · ${formatDeductionDayLabel(a.deductionDay)}` : ""}`
              : a.instalments.length
                ? "Fully paid"
                : "No payment plan"}
          </div>
        </div>
      </div>

      <div className="section-head">
        <h3>
          {a.paymentMethod === "giro" ? "GIRO payment plan" : "Payment"}
          {a.deductionDay ? ` · deducted on the ${formatDeductionDayLabel(a.deductionDay)}` : ""}
          {a.defaultFinancialAccountId ? ` from ${accountName(a.defaultFinancialAccountId)}` : ""}
        </h3>
      </div>
      {Math.abs(planTotal - a.taxPayable) >= 0.01 && a.instalments.length > 0 ? (
        <div className="callout urgent">
          The plan adds up to {fmt2(planTotal)}, not the {fmt2(a.taxPayable)} payable. Edit the
          plan to match IRAS.
        </div>
      ) : null}
      {a.instalments.length === 0 ? (
        <p className="note">No payment plan yet. Click Edit to add one.</p>
      ) : (
        <div className="card table-scroll">
          <table className="recurring-table">
            <thead>
              <tr>
                <th>Payment month</th>
                <th className="num">Amount</th>
                <th className="num">Amount paid</th>
                <th className="num">Balance</th>
                <th>Status</th>
                <th>Remarks</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {a.instalments.map((inst) => {
                const amtPaid = inst.payment?.amount ?? (inst.markedPaidOn ? inst.amount : 0);
                const paid = isInstalmentPaid(inst);
                const due = !paid && inst.dueMonth <= nowYm;
                const expenseId = inst.payment?.expenseId ?? null;
                const row: TaxDueRow | null = inst.id
                  ? {
                      assessmentId: a.id ?? "",
                      yearOfAssessment: a.yearOfAssessment,
                      instalmentId: inst.id,
                      seq: inst.seq,
                      count: a.instalments.length,
                      dueMonth: inst.dueMonth,
                      amount: inst.amount,
                      deductionDay: a.deductionDay,
                      defaultFinancialAccountId: a.defaultFinancialAccountId,
                      budgetCategory: a.budgetCategory,
                      paymentMethod: a.paymentMethod,
                      payment: inst.payment ?? null,
                      markedPaidOn: inst.markedPaidOn ?? null,
                    }
                  : null;
                return (
                  <Fragment key={inst.id ?? inst.seq}>
                    <tr>
                      <td>{formatMonthLabel(inst.dueMonth)}</td>
                      <td className="num">{fmt2(inst.amount)}</td>
                      <td className="num">{fmt2(amtPaid)}</td>
                      <td className="num">{fmt2(Math.max(0, roundCents(inst.amount - amtPaid)))}</td>
                      <td>
                        {paid ? (
                          <span className="tag t-live">Paid</span>
                        ) : due ? (
                          <span className="tag t-warn">Due</span>
                        ) : (
                          <span className="note">Upcoming</span>
                        )}
                      </td>
                      <td className="note">
                        {inst.payment
                          ? `${formatDate(inst.payment.spentAt)}${inst.payment.accountName ? ` · ${inst.payment.accountName}` : ""}`
                          : inst.markedPaidOn
                            ? `${formatDate(inst.markedPaidOn)} · marked paid, no transaction`
                            : ""}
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
                        ) : inst.markedPaidOn && inst.id ? (
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={undoingId === inst.id}
                            onClick={() => void toggleMark(inst.id!, null)}
                          >
                            {undoingId === inst.id ? "Undo-ing…" : "Undo"}
                          </button>
                        ) : row && payingId !== inst.id ? (
                          <>
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={() => setPayingId(inst.id ?? null)}
                            >
                              Record payment
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              title="Paid outside the app: counts as paid, no expense is created"
                              disabled={undoingId === inst.id}
                              onClick={() =>
                                void toggleMark(
                                  inst.id!,
                                  defaultMarkedPaidOn(inst.dueMonth, a.deductionDay)
                                )
                              }
                            >
                              Mark paid
                            </button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                    {row && payingId === inst.id ? (
                      <tr className="recurring-pay-row">
                        <td colSpan={7}>
                          <TaxPaymentForm
                            row={row}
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
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{fmt2(planTotal)}</td>
                <td className="num">{fmt2(paid)}</td>
                <td className="num">{fmt2(Math.max(0, roundCents(planTotal - paid)))}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {a.notes ? <p className="note" style={{ marginTop: 12 }}>{a.notes}</p> : null}
    </>
  );
}
