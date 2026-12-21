"use client";

import { useState } from "react";
import { DecimalInput } from "@/components/DecimalInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { fmt2 } from "@/lib/finance/helpers";
import {
  buildInstalmentPlan,
  chargeableIncome,
  estimatedTaxPayable,
  instalmentsTotal,
  totalDeductions,
  totalIncome,
} from "@/lib/tax/calc";
import type {
  TaxAssessment,
  TaxDeductionGroup,
  TaxInstalment,
  TaxPaymentMethod,
} from "@/lib/tax/types";

/** A blank YA, shaped like a typical employee's notice of assessment. */
export function newTaxAssessment(ya: number, budgetCategory = ""): TaxAssessment {
  return {
    yearOfAssessment: ya,
    incomeLines: [{ label: "Employment", amount: 0 }],
    deductionLines: [
      { group: "donation", label: "Donations", amount: 0 },
      { group: "relief", label: "Earned Income", amount: 1000 },
      { group: "relief", label: "Provident Fund/ Life Insurance", amount: 0 },
    ],
    rebate: 0,
    taxPayable: 0,
    dueDate: null,
    paymentMethod: "giro",
    deductionDay: 6,
    defaultFinancialAccountId: null,
    budgetCategory,
    notes: "",
    instalments: [],
  };
}

/** Keeps the id (and so the payment) of an instalment whose month is unchanged. */
function keepIds(plan: TaxInstalment[], previous: TaxInstalment[]): TaxInstalment[] {
  return plan.map((p) => {
    const old = previous.find((o) => o.dueMonth === p.dueMonth);
    return old ? { ...p, id: old.id, payment: old.payment, markedPaidOn: old.markedPaidOn } : p;
  });
}

type Props = {
  initial: TaxAssessment;
  /** Expense budget categories (fixed / spend). */
  categories: string[];
  saving: boolean;
  onSave: (a: TaxAssessment) => void;
  onCancel: () => void;
};

export function TaxAssessmentForm({ initial, categories, saving, onSave, onCancel }: Props) {
  const { accounts } = useFinancialAccounts();
  const [a, setA] = useState<TaxAssessment>(initial);
  const [planCount, setPlanCount] = useState(
    initial.paymentMethod === "giro" && initial.instalments.length ? initial.instalments.length : 12
  );
  const [planStart, setPlanStart] = useState(
    initial.instalments[0]?.dueMonth ?? `${initial.yearOfAssessment}-05`
  );
  const [msg, setMsg] = useState("");

  const set = <K extends keyof TaxAssessment>(k: K, v: TaxAssessment[K]) =>
    setA((prev) => ({ ...prev, [k]: v }));

  const estimate = estimatedTaxPayable(a);
  const planTotal = instalmentsTotal(a.instalments);

  const generatePlan = () => {
    if (!/^\d{4}-\d{2}$/.test(planStart)) {
      setMsg("Pick the first deduction month");
      return;
    }
    setMsg("");
    set("instalments", keepIds(buildInstalmentPlan(a.taxPayable, planCount, planStart), a.instalments));
  };

  const updateInstalment = (idx: number, patch: Partial<TaxInstalment>) =>
    set(
      "instalments",
      a.instalments.map((x, i) => (i === idx ? { ...x, ...patch } : x))
    );

  const submit = () => {
    let out = a;
    if (a.paymentMethod === "one_time") {
      // One payment: a single "instalment" in the month it is due.
      const month = (a.dueDate ?? "").slice(0, 7);
      if (!month) {
        setMsg("Enter the due date for a one-time payment");
        return;
      }
      out = {
        ...a,
        instalments: keepIds([{ seq: 1, dueMonth: month, amount: a.taxPayable }], a.instalments),
      };
    }
    setMsg("");
    onSave(out);
  };

  const groupOptions: { value: TaxDeductionGroup; label: string }[] = [
    { value: "expense", label: "Expense" },
    { value: "donation", label: "Donation" },
    { value: "relief", label: "Relief" },
  ];

  return (
    <div className="card tax-form">
      <div className="tax-form-grid">
        <label className="field">
          Year of Assessment
          <input
            type="number"
            min={2000}
            max={2100}
            value={a.yearOfAssessment}
            onChange={(e) => set("yearOfAssessment", Number(e.target.value))}
          />
          <span className="note">Income earned in {a.yearOfAssessment - 1}</span>
        </label>
        <label className="field">
          Tax payable by
          <input
            type="date"
            value={a.dueDate ?? ""}
            onChange={(e) => set("dueDate", e.target.value || null)}
          />
        </label>
      </div>

      <h3>Income</h3>
      {a.incomeLines.map((l, i) => (
        <div className="tax-line-row" key={i}>
          <input
            type="text"
            placeholder="e.g. Employment"
            value={l.label}
            onChange={(e) =>
              set(
                "incomeLines",
                a.incomeLines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
              )
            }
          />
          <DecimalInput
            value={l.amount}
            step={0.01}
            aria-label="Income amount"
            onChange={(n) =>
              set(
                "incomeLines",
                a.incomeLines.map((x, j) => (j === i ? { ...x, amount: n } : x))
              )
            }
          />
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => set("incomeLines", a.incomeLines.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => set("incomeLines", [...a.incomeLines, { label: "", amount: 0 }])}
      >
        + Income line
      </button>

      <h3>Deductions</h3>
      {a.deductionLines.map((l, i) => (
        <div className="tax-line-row tax-deduction-row" key={i}>
          <select
            value={l.group}
            aria-label="Deduction type"
            onChange={(e) =>
              set(
                "deductionLines",
                a.deductionLines.map((x, j) =>
                  j === i ? { ...x, group: e.target.value as TaxDeductionGroup } : x
                )
              )
            }
          >
            {groupOptions.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="e.g. Earned Income"
            value={l.label}
            onChange={(e) =>
              set(
                "deductionLines",
                a.deductionLines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
              )
            }
          />
          <DecimalInput
            value={l.amount}
            step={0.01}
            aria-label="Deduction amount"
            onChange={(n) =>
              set(
                "deductionLines",
                a.deductionLines.map((x, j) => (j === i ? { ...x, amount: n } : x))
              )
            }
          />
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => set("deductionLines", a.deductionLines.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn ghost sm"
        onClick={() =>
          set("deductionLines", [...a.deductionLines, { group: "relief", label: "", amount: 0 }])
        }
      >
        + Deduction line
      </button>

      <div className="tax-form-grid" style={{ marginTop: 16 }}>
        <label className="field">
          Rebate (if any)
          <DecimalInput value={a.rebate} step={0.01} onChange={(n) => set("rebate", n)} />
        </label>
        <label className="field">
          Tax payable (from the notice)
          <DecimalInput value={a.taxPayable} step={0.01} onChange={(n) => set("taxPayable", n)} />
          <span className="note">
            Income {fmt2(totalIncome(a))} − deductions {fmt2(totalDeductions(a))} = chargeable{" "}
            {fmt2(chargeableIncome(a))} → estimated tax {fmt2(estimate)}{" "}
            {Math.abs(estimate - a.taxPayable) >= 0.01 ? (
              <button type="button" className="btn ghost sm" onClick={() => set("taxPayable", estimate)}>
                Use estimate
              </button>
            ) : null}
          </span>
        </label>
      </div>

      <h3>Payment</h3>
      <SegmentedControl<TaxPaymentMethod>
        label="Payment method"
        value={a.paymentMethod}
        onChange={(v) => set("paymentMethod", v)}
        options={[
          { value: "giro", label: "GIRO instalments" },
          { value: "one_time", label: "One payment" },
        ]}
      />
      <div className="tax-form-grid" style={{ marginTop: 12 }}>
        <label className="field">
          {a.paymentMethod === "giro" ? "GIRO deduction day" : "Pay on day"}
          <input
            type="number"
            min={1}
            max={31}
            value={a.deductionDay ?? ""}
            onChange={(e) => set("deductionDay", e.target.value ? Number(e.target.value) : null)}
          />
        </label>
        <label className="field">
          Pay from
          <select
            value={a.defaultFinancialAccountId ?? ""}
            onChange={(e) => set("defaultFinancialAccountId", e.target.value || null)}
          >
            <option value="">—</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Budget category for payments
          <select value={a.budgetCategory} onChange={(e) => set("budgetCategory", e.target.value)}>
            <option value="">—</option>
            {[...new Set([...categories, a.budgetCategory].filter(Boolean))].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>

      {a.paymentMethod === "giro" ? (
        <>
          <div className="tax-form-grid" style={{ marginTop: 12, alignItems: "end" }}>
            <label className="field">
              Instalments
              <input
                type="number"
                min={1}
                max={24}
                value={planCount}
                onChange={(e) => setPlanCount(Number(e.target.value) || 1)}
              />
            </label>
            <label className="field">
              First deduction month
              <input type="month" value={planStart} onChange={(e) => setPlanStart(e.target.value)} />
            </label>
            <div>
              <button type="button" className="btn sm" onClick={generatePlan}>
                {a.instalments.length ? "Rebuild plan" : "Build plan"}
              </button>
            </div>
          </div>
          <p className="note">
            Splits {fmt2(a.taxPayable)} evenly; the last instalment takes the rounding difference, as
            IRAS does. Adjust any month or amount below to match your GIRO plan.
          </p>
          {a.instalments.length ? (
            <div className="table-scroll">
              <table className="recurring-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Payment month</th>
                    <th className="num">Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {a.instalments.map((inst, i) => (
                    <tr key={inst.id ?? `new-${i}`}>
                      <td>{i + 1}</td>
                      <td>
                        <input
                          type="month"
                          value={inst.dueMonth}
                          onChange={(e) => updateInstalment(i, { dueMonth: e.target.value })}
                        />
                      </td>
                      <td className="num">
                        <DecimalInput
                          value={inst.amount}
                          step={0.01}
                          aria-label="Instalment amount"
                          onChange={(n) => updateInstalment(i, { amount: n })}
                        />
                      </td>
                      <td>
                        {inst.payment || inst.markedPaidOn ? (
                          <span className="tag t-live">Paid</span>
                        ) : (
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() =>
                              set("instalments", a.instalments.filter((_, j) => j !== i))
                            }
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Total</td>
                    <td className="num">{fmt2(planTotal)}</td>
                    <td>
                      {Math.abs(planTotal - a.taxPayable) >= 0.01 ? (
                        <span className="tag t-warn">≠ {fmt2(a.taxPayable)}</span>
                      ) : null}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : null}
        </>
      ) : null}

      <label className="field" style={{ marginTop: 16 }}>
        Notes
        <input type="text" value={a.notes} onChange={(e) => set("notes", e.target.value)} />
      </label>

      <div className="toolbar" style={{ marginTop: 16 }}>
        <button type="button" className="btn" disabled={saving} onClick={submit}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
        {msg ? <span className="note">{msg}</span> : null}
      </div>
    </div>
  );
}
