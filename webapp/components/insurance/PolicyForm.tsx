"use client";

import { useState } from "react";
import { DecimalInput } from "@/components/DecimalInput";
import { RecurringScheduleFields } from "@/components/recurring/RecurringScheduleFields";
import { fmt2 } from "@/lib/finance/helpers";
import {
  BENEFIT_KINDS,
  FREQUENCIES,
  POLICY_TYPES,
  billedPremium,
  budgetPremium,
  policyProblem,
} from "@/lib/insurance/policy";
import type {
  InsuranceBenefit,
  InsuranceBenefitKind,
  InsuranceFrequency,
  InsurancePolicy,
  InsurancePolicyType,
  Loan,
} from "@/lib/types";

function options(map: Record<string, string | { label: string }>) {
  return Object.entries(map).map(([value, v]) => (
    <option key={value} value={value}>
      {typeof v === "string" ? v : v.label}
    </option>
  ));
}

type Props = {
  policy: InsurancePolicy;
  loans: Loan[];
  saving: boolean;
  onSave: (p: InsurancePolicy) => void;
  onCancel: () => void;
  /** Absent for a policy that isn't saved yet. */
  onDelete?: () => void;
};

export function PolicyForm({ policy, loans, saving, onSave, onCancel, onDelete }: Props) {
  const [p, setP] = useState<InsurancePolicy>(() => ({
    ...policy,
    premiumAmount: billedPremium(policy),
    benefits: policy.benefits ?? [],
  }));
  const [problem, setProblem] = useState("");
  const patch = (x: Partial<InsurancePolicy>) => setP((prev) => ({ ...prev, ...x }));
  const benefits = p.benefits ?? [];
  const patchBenefit = (i: number, x: Partial<InsuranceBenefit>) =>
    patch({ benefits: benefits.map((b, j) => (j === i ? { ...b, ...x } : b)) });

  const dateField = (
    label: string,
    key: "startDate" | "endDate" | "premiumEndDate" | "premiumChangeOn"
  ) => (
    <label>
      {label}
      <input
        type="date"
        value={p[key] ?? ""}
        onChange={(e) => patch({ [key]: e.target.value || null })}
      />
    </label>
  );

  const submit = () => {
    const found = policyProblem(p);
    setProblem(found ?? "");
    if (!found) onSave(p);
  };

  return (
    <form
      className="card insurance-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3>{policy.id ? `Edit ${policy.name || "policy"}` : "Add policy"}</h3>
      <div className="ilp-edit-grid">
        <label>
          Plan name
          <input type="text" value={p.name} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <label>
          Insurer
          <input type="text" value={p.insurer} onChange={(e) => patch({ insurer: e.target.value })} />
        </label>
        <label>
          Type
          <select
            value={p.policyType ?? "other"}
            onChange={(e) => patch({ policyType: e.target.value as InsurancePolicyType })}
          >
            {options(POLICY_TYPES)}
          </select>
        </label>
        <label>
          Policy no.
          <input
            type="text"
            value={p.policyNo ?? ""}
            onChange={(e) => patch({ policyNo: e.target.value })}
          />
        </label>
        {dateField("Cover starts", "startDate")}
        {dateField("Cover ends", "endDate")}
        <label>
          Billed
          <select
            value={p.frequency ?? "monthly"}
            onChange={(e) => patch({ frequency: e.target.value as InsuranceFrequency })}
          >
            {options(FREQUENCIES)}
          </select>
        </label>
        <label>
          Premium each time
          <DecimalInput
            value={p.premiumAmount ?? 0}
            step={0.01}
            onChange={(v) => patch({ premiumAmount: v })}
          />
        </label>
        {dateField("Last premium due", "premiumEndDate")}
        <label>
          Paid through an instalment plan?
          <select
            value={p.instalmentLoanId ?? ""}
            onChange={(e) => patch({ instalmentLoanId: e.target.value || null })}
          >
            <option value="">No</option>
            {loans.map((l) =>
              l.id ? (
                <option key={l.id} value={l.id}>
                  {l.name} ({fmt2(l.monthly)}/mo)
                </option>
              ) : null
            )}
          </select>
        </label>
        {dateField("Price changes on", "premiumChangeOn")}
        <label>
          New premium
          <DecimalInput
            value={p.premiumChangeAmount ?? 0}
            step={0.01}
            onChange={(v) => patch({ premiumChangeAmount: v || null })}
          />
        </label>
        <label>
          Paid before using this app
          <input
            type="number"
            min={0}
            step={0.01}
            placeholder="Worked out from due dates"
            value={p.paidBeforeAmount ?? ""}
            onChange={(e) =>
              patch({ paidBeforeAmount: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })
            }
          />
        </label>
        <div className="full">
          <RecurringScheduleFields
            deductionDay={p.deductionDay}
            defaultFinancialAccountId={p.defaultFinancialAccountId}
            onDeductionDayChange={(day) => patch({ deductionDay: day })}
            onAccountChange={(id) => patch({ defaultFinancialAccountId: id })}
          />
        </div>
      </div>

      <h4>What it covers</h4>
      {benefits.map((b, i) => (
        <div className="insurance-benefit-edit" key={i}>
          <select
            value={b.kind}
            aria-label="Kind of cover"
            onChange={(e) => patchBenefit(i, { kind: e.target.value as InsuranceBenefitKind })}
          >
            {options(BENEFIT_KINDS)}
          </select>
          <input
            type="text"
            value={b.label}
            aria-label="Cover details"
            placeholder="Details (optional)"
            onChange={(e) => patchBenefit(i, { label: e.target.value })}
          />
          <DecimalInput
            value={b.amount}
            aria-label="Cover amount"
            onChange={(v) => patchBenefit(i, { amount: v })}
          />
          <button
            type="button"
            className="btn del sm"
            aria-label={`Remove ${BENEFIT_KINDS[b.kind]} cover`}
            onClick={() => patch({ benefits: benefits.filter((_, j) => j !== i) })}
          >
            del
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => patch({ benefits: [...benefits, { kind: "death", label: "", amount: 0 }] })}
      >
        + Add cover
      </button>

      <div className="ilp-edit-grid insurance-form-end">
        <label className="full">
          Notes
          <input type="text" value={p.notes} onChange={(e) => patch({ notes: e.target.value })} />
        </label>
      </div>
      <label className="insurance-ended">
        <input
          type="checkbox"
          checked={p.ended ?? false}
          onChange={(e) => patch({ ended: e.target.checked })}
        />
        This policy has ended (keeps its payment history, stops counting its premium and cover)
      </label>
      <p className="note">
        Budget will count {fmt2(budgetPremium(p))}/mo
        {p.instalmentLoanId && !p.ended
          ? ", because the instalment plan is already counted under Debts & Loans."
          : "."}
      </p>
      {problem ? (
        <p className="insurance-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="toolbar">
        <button type="submit" className="btn sm" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn ghost sm" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
        {onDelete ? (
          <button type="button" className="btn del sm" disabled={saving} onClick={onDelete}>
            Delete policy
          </button>
        ) : null}
      </div>
    </form>
  );
}
