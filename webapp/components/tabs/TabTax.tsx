"use client";

import { EmptyState } from "@/components/ui/States";
import { Tip } from "@/components/ui/Tip";
import { useMemo, useState } from "react";
import { useTax } from "@/hooks/useTax";
import { useAppData } from "@/hooks/useAppData";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { budgetLinesForMonth } from "@/lib/finance/budget";
import { currentYm } from "@/lib/finance/helpers";
import { defaultTaxCategory } from "@/lib/tax/default-category";
import type { TaxAssessment } from "@/lib/tax/types";
import { notifySaveFailed, notifySuccess, notifyError, errorMessage } from "@/lib/ui/notify";
import { ErrorState } from "@/components/ui/States";
import { InlineConfirm } from "@/components/InlineConfirm";
import { TaxAssessmentForm, newTaxAssessment } from "@/components/tax/TaxAssessmentForm";
import { TaxAssessmentView } from "@/components/tax/TaxAssessmentView";
import { TaxEstimatePanel } from "@/components/tax/TaxEstimatePanel";

type Props = { enabled: boolean };

export function TabTax({ enabled }: Props) {
  const tax = useTax(enabled);
  const { state } = useAppData();
  const { accounts } = useFinancialAccounts();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The YA being edited (new ones have no id). */
  const [editing, setEditing] = useState<TaxAssessment | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [estimating, setEstimating] = useState(false);
  /** Next year's YA: income earned this calendar year. */
  const estimateYa = Number(currentYm().slice(0, 4)) + 1;

  const categories = useMemo(() => {
    const names = budgetLinesForMonth(state, currentYm())
      .filter((b) => b.type === "fixed" || b.type === "spend")
      .map((b) => b.cat)
      .filter(Boolean);
    return [...new Set(names)];
  }, [state]);
  const taxCategory = defaultTaxCategory(budgetLinesForMonth(state, currentYm()));

  const selected =
    tax.assessments.find((a) => a.id === selectedId) ?? tax.assessments[0] ?? null;
  const accountName = (id: string | null) =>
    id ? accounts.find((a) => a.id === id)?.name ?? "—" : "—";

  const startNew = () => {
    const latest = tax.assessments[0];
    const ya = latest ? latest.yearOfAssessment + 1 : Number(currentYm().slice(0, 4));
    const draft = newTaxAssessment(ya, latest?.budgetCategory || taxCategory);
    if (latest) {
      draft.incomeLines = latest.incomeLines.map((l) => ({ ...l, amount: 0 }));
      draft.deductionLines = latest.deductionLines.map((l) => ({ ...l, amount: 0 }));
      draft.paymentMethod = latest.paymentMethod;
      draft.deductionDay = latest.deductionDay;
      draft.defaultFinancialAccountId = latest.defaultFinancialAccountId;
    }
    setEditing(draft);
  };

  const save = async (a: TaxAssessment) => {
    setSaving(true);
    try {
      const id = await tax.save(a);
      setSelectedId(id);
      setEditing(null);
      setEstimating(false);
      notifySuccess(`YA ${a.yearOfAssessment} saved`);
    } catch (e) {
      notifySaveFailed(`YA ${a.yearOfAssessment}`, e);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: TaxAssessment) => {
    if (!a.id) return;
    setDeleting(true);
    try {
      await tax.remove(a.id);
      setSelectedId(null);
      setConfirmDelete(false);
    } catch (e) {
      notifyError(errorMessage(e, "Failed to delete"));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="panel on">
      <div className="section-head">
        <h2>Income Tax</h2>
        {!editing && !estimating ? (
          <div className="toolbar" style={{ margin: 0, gap: 8 }}>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setEstimating(true)}
              disabled={!tax.configured}
            >
              Estimate YA {estimateYa}
            </button>
            <button type="button" className="btn sm" onClick={startNew} disabled={!tax.configured}>
              + Year of Assessment
            </button>
          </div>
        ) : null}
      </div>

      <Tip>
        Enter each <b>Year of Assessment</b> from your IRAS notice — income, deductions and tax
        payable — and its <b>GIRO plan</b>. Each month&apos;s deduction shows up on the{" "}
        <b>Recurring</b> page under Income Tax, where you record it like any other payment.
      </Tip>

      {tax.loadError ? (
        <ErrorState message={tax.loadError} onRetry={() => void tax.reload()} />
      ) : estimating ? (
        <TaxEstimatePanel
          yearOfAssessment={estimateYa}
          dateOfBirth={state.dateOfBirth}
          sa={state.sa}
          ma={state.ma}
          latest={tax.assessments[0] ?? null}
          defaultBudgetCategory={taxCategory}
          exists={tax.assessments.some((a) => a.yearOfAssessment === estimateYa)}
          saving={saving}
          onSaveDraft={(a) => void save(a)}
          onClose={() => setEstimating(false)}
        />
      ) : editing ? (
        <TaxAssessmentForm
          key={editing.id ?? "new"}
          initial={editing}
          categories={categories}
          saving={saving}
          onSave={(a) => void save(a)}
          onCancel={() => setEditing(null)}
        />
      ) : tax.loading && tax.assessments.length === 0 ? (
        <p className="loading">Loading tax records…</p>
      ) : !selected ? (
        <div className="card">
          <EmptyState
            emoji="🏛️"
            title="No years of assessment yet"
            action={
              <button type="button" className="btn sm" onClick={startNew} disabled={!tax.configured}>
                Add a year
              </button>
            }
          >
            Copy the figures from your IRAS notice to track your tax and GIRO plan.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="toolbar" style={{ marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
            <div className="seg" role="group" aria-label="Year of assessment">
              {tax.assessments.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={a.id === selected.id}
                  onClick={() => {
                    setSelectedId(a.id ?? null);
                    setConfirmDelete(false);
                  }}
                >
                  YA {a.yearOfAssessment}
                </button>
              ))}
            </div>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn ghost sm" onClick={() => setEditing(selected)}>
              Edit
            </button>
            {confirmDelete ? (
              <InlineConfirm
                prompt={`Delete YA ${selected.yearOfAssessment} and its payment plan? Recorded payments stay as expenses.`}
                confirmLabel="Delete"
                busy={deleting}
                onConfirm={() => void remove(selected)}
                onCancel={() => setConfirmDelete(false)}
              />
            ) : (
              <button type="button" className="btn ghost sm" onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            )}
          </div>
          <h3 className="tax-ya-title">Year of Assessment {selected.yearOfAssessment}</h3>
          <TaxAssessmentView
            assessment={selected}
            accountName={accountName}
            categories={categories}
          />
        </>
      )}
    </section>
  );
}
