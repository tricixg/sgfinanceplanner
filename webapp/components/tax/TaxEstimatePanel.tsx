"use client";

import { useEffect, useRef, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { DecimalInput } from "@/components/DecimalInput";
import { ErrorState } from "@/components/ui/States";
import { TaxSaver } from "@/components/tax/TaxSaver";
import { fmt2 } from "@/lib/finance/helpers";
import {
  ageAtYearEnd,
  categoryYearAmount,
  defaultCategoryOptions,
  earnedIncomeReliefForAge,
  employeeCpfRateForAge,
  estimateTax,
  RELIEF_CAP,
  type EstimateCategory,
  type EstimateCategoryOptions,
  type EstimateExtra,
  type TaxEstimateInput,
} from "@/lib/tax/estimate";
import type { TaxAssessment, TaxDeductionGroup, TaxDeductionLine } from "@/lib/tax/types";
import { errorMessage, notifyError } from "@/lib/ui/notify";

type Props = {
  yearOfAssessment: number;
  /** YYYY-MM-DD, for age-based CPF rate and earned income relief. */
  dateOfBirth?: string;
  /** CPF SA and MediSave balances, for the tax-saver's top-up limit. */
  sa?: number;
  ma?: number;
  /** Scroll to the tax-saver once the income has loaded. */
  openSaver?: boolean;
  /** Most recent YA, to carry over donations and other reliefs. */
  latest: TaxAssessment | null;
  /** True when this YA is already saved (save is then disabled). */
  exists: boolean;
  saving: boolean;
  onSaveDraft: (draft: TaxAssessment) => void;
  onClose: () => void;
};

/** Reliefs the estimate works out itself; not carried over from the last notice. */
const COMPUTED_RELIEF = /earned income|provident|cpf/i;

const GROUP_LABEL: Record<TaxDeductionGroup, string> = {
  donation: "Donation",
  relief: "Relief",
  expense: "Expense",
};

export function TaxEstimatePanel({
  yearOfAssessment: ya,
  dateOfBirth,
  sa = 0,
  ma = 0,
  openSaver = false,
  latest,
  exists,
  saving,
  onSaveDraft,
  onClose,
}: Props) {
  const incomeYear = ya - 1;
  const age = ageAtYearEnd(dateOfBirth, incomeYear);

  const [categories, setCategories] = useState<EstimateCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [options, setOptions] = useState<Record<string, EstimateCategoryOptions>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [extras, setExtras] = useState<EstimateExtra[]>([]);
  const [extrasDirty, setExtrasDirty] = useState(false);
  const [savingExtras, setSavingExtras] = useState(false);
  const [cpfRatePct, setCpfRatePct] = useState(employeeCpfRateForAge(age) * 100);
  const [earnedRelief, setEarnedRelief] = useState(earnedIncomeReliefForAge(age));
  const [rebate, setRebate] = useState(0);
  const [others, setOthers] = useState<TaxDeductionLine[]>(() =>
    (latest?.deductionLines ?? [{ group: "donation", label: "Donations", amount: 0 }]).filter(
      (l) => !(l.group === "relief" && COMPUTED_RELIEF.test(l.label))
    )
  );

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const { res, data } = await fetchJson<{
          categories?: EstimateCategory[];
          extras?: EstimateExtra[];
          error?: string;
        }>(
          `/api/tax/estimate?year=${incomeYear}`,
          { credentials: "include" }
        );
        if (!res.ok) throw new Error(data.error ?? "Couldn't load your income.");
        if (!cancelled) {
          setCategories(data.categories ?? []);
          setExtras(data.extras ?? []);
          setExtrasDirty(false);
        }
      } catch (e) {
        console.error("[TaxEstimatePanel] load failed", e);
        if (!cancelled) setLoadError(errorMessage(e, "Couldn't load your income."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [incomeYear, reloadKey]);

  const hasExtras = extras.some((x) => x.gross > 0 || x.employeeCpf > 0);
  const optionFor = (c: EstimateCategory) => options[c.id] ?? defaultCategoryOptions(c, hasExtras);

  const editExtra = (i: number, patch: Partial<EstimateExtra>) => {
    setExtras((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setExtrasDirty(true);
  };

  const saveExtras = async () => {
    setSavingExtras(true);
    try {
      const { res, data } = await fetchJson<{ extras?: EstimateExtra[]; error?: string }>("/api/tax/estimate", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: incomeYear, extras }),
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      setExtras(data.extras ?? extras);
      setExtrasDirty(false);
    } catch (e) {
      notifyError(errorMessage(e, "Failed to save"));
    } finally {
      setSavingExtras(false);
    }
  };
  const setOption = (c: EstimateCategory, patch: Partial<EstimateCategoryOptions>) =>
    setOptions((prev) => ({ ...prev, [c.id]: { ...optionFor(c), ...patch } }));

  const toggleTaxable = async (c: EstimateCategory, taxable: boolean) => {
    setSavingId(c.id);
    setCategories((prev) => prev.map((x) => (x.id === c.id ? { ...x, taxable } : x)));
    try {
      const { res, data } = await fetchJson<{ error?: string }>("/api/tax/estimate", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: c.id, taxable }),
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to update");
    } catch (e) {
      setCategories((prev) => prev.map((x) => (x.id === c.id ? { ...x, taxable: !taxable } : x)));
      notifyError(errorMessage(e, "Failed to update"));
    } finally {
      setSavingId(null);
    }
  };

  const estimateInput: TaxEstimateInput = {
    yearOfAssessment: ya,
    categories,
    options,
    extras,
    employeeCpfRate: cpfRatePct / 100,
    earnedIncomeRelief: earnedRelief,
    otherDeductions: others,
    rebate,
  };
  const est = estimateTax(estimateInput);

  const anyTaxable = categories.some((c) => c.taxable);
  const showSaver = !loading && !loadError && anyTaxable && est.income > 0;
  const saverRef = useRef<HTMLDivElement>(null);
  const scrolledToSaver = useRef(false);
  useEffect(() => {
    if (!openSaver || !showSaver || scrolledToSaver.current) return;
    scrolledToSaver.current = true;
    saverRef.current?.scrollIntoView?.({ block: "start" });
  }, [openSaver, showSaver]);
  const missingMonths = categories
    .filter((c) => c.taxable && c.months.length > 0 && c.months.length < 12)
    .map((c) => c.months.length);

  const saveDraft = () =>
    onSaveDraft({
      yearOfAssessment: ya,
      incomeLines: est.incomeLines,
      deductionLines: est.deductionLines,
      rebate: est.rebate,
      taxPayable: est.tax,
      dueDate: null,
      paymentMethod: latest?.paymentMethod ?? "giro",
      deductionDay: latest?.deductionDay ?? null,
      defaultFinancialAccountId: latest?.defaultFinancialAccountId ?? null,
      budgetCategory: latest?.budgetCategory ?? "",
      notes: `Estimate from income recorded in ${incomeYear}. Update with the notice of assessment when it arrives.`,
      instalments: [],
    });

  return (
    <div className="card tax-form tax-estimate">
      <div className="section-head" style={{ marginBottom: 4 }}>
        <h3 style={{ margin: 0 }}>Estimate for YA {ya}</h3>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="note">
        YA {ya} taxes income earned from 1 Jan to 31 Dec {incomeYear}. Uses the resident rates in force
        since YA 2024 (0% on the first $20,000, rising to 24% above $1 million). No personal tax
        rebate has been announced for YA {ya}; add one below if Budget {ya} gives one.
      </p>

      <h3>Income in {incomeYear}</h3>
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : loading ? (
        <p className="loading">Loading income…</p>
      ) : (
        <div className="table-scroll">
          <table className="recurring-table tax-estimate-table">
            <thead>
              <tr>
                <th>Taxable</th>
                <th>Category</th>
                <th className="num">Recorded</th>
                <th>Months</th>
                <th title="Deposits are pay after your CPF: add the employee CPF back">Take-home</th>
                <th title="Scale up to 12 months from the months recorded">Full year</th>
                <th className="num">Counted</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => {
                const opt = optionFor(c);
                return (
                  <tr key={c.id} className={c.taxable ? "" : "tax-muted"}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${c.name} is taxable`}
                        checked={c.taxable}
                        disabled={savingId === c.id}
                        onChange={(e) => void toggleTaxable(c, e.target.checked)}
                      />
                    </td>
                    <td>{c.name}</td>
                    <td className="num">{fmt2(c.total)}</td>
                    <td>{c.months.length}</td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${c.name} is take-home pay`}
                        checked={opt.takeHome}
                        disabled={!c.taxable}
                        onChange={(e) => setOption(c, { takeHome: e.target.checked })}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Scale ${c.name} up to a full year`}
                        checked={opt.annualise}
                        disabled={!c.taxable || c.months.length === 0 || c.months.length >= 12}
                        onChange={(e) => setOption(c, { annualise: e.target.checked })}
                      />
                    </td>
                    <td className="num">
                      {c.taxable ? fmt2(categoryYearAmount(c, opt.annualise)) : "—"}
                    </td>
                  </tr>
                );
              })}
              {extras
                .filter((x) => x.gross > 0)
                .map((x, i) => (
                  <tr key={`extra-${i}`} className="tax-extra-income">
                    <td>
                      <input type="checkbox" aria-label={`${x.label || "Income not in the app"} is taxable`} checked disabled />
                    </td>
                    <td>
                      {x.label || "Income not recorded in the app"}
                      <div className="note">Not in the app · gross, CPF {fmt2(x.employeeCpf)}</div>
                    </td>
                    <td className="num">{fmt2(x.gross)}</td>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td className="num">{fmt2(x.gross)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="note">
        Tick the categories IRAS taxes. Usually taxable: salary, bonus, allowances (e.g. on-call,
        transport or phone allowances paid with salary) and side income such as content creation
        (after its expenses). Usually not taxable: reimbursements and claims, Singapore bank
        interest, card cashback and gambling winnings. Your ticks are saved.
        {missingMonths.length
          ? " Some taxable categories have fewer than 12 months recorded — use Full year, or add the missing months below."
          : ""}
      </p>

      <h3>Income not recorded in the app</h3>
      {extras.map((x, i) => (
        <div className="tax-line-row tax-extra-row" key={i}>
          <input
            type="text"
            value={x.label}
            aria-label="Income description"
            placeholder="e.g. Salary Jan–Apr (payslips)"
            onChange={(e) => editExtra(i, { label: e.target.value })}
          />
          <label className="field">
            Gross pay
            <DecimalInput
              value={x.gross}
              step={0.01}
              min={0}
              aria-label="Gross pay"
              onChange={(n) => editExtra(i, { gross: n })}
            />
          </label>
          <label className="field">
            Employee CPF
            <DecimalInput
              value={x.employeeCpf}
              step={0.01}
              min={0}
              aria-label="Employee CPF"
              onChange={(n) => editExtra(i, { employeeCpf: n })}
            />
          </label>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              setExtras(extras.filter((_, j) => j !== i));
              setExtrasDirty(true);
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="toolbar">
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            setExtras([...extras, { label: "", gross: 0, employeeCpf: 0 }]);
            setExtrasDirty(true);
          }}
        >
          + Income line
        </button>
        {extrasDirty ? (
          <button type="button" className="btn sm" disabled={savingExtras} onClick={() => void saveExtras()}>
            {savingExtras ? "Saving…" : "Save income lines"}
          </button>
        ) : null}
      </div>
      <p className="note">
        Pay from payslips for months not in the app, at gross (before CPF), with the employee CPF
        shown on the payslip. It counts as income and its CPF as CPF relief; account balances
        don&apos;t change. When you add lines here, salary in the app is no longer scaled up to a
        full year.
      </p>

      <div className="tax-form-grid" style={{ marginTop: 12 }}>
        <label className="field">
          Employee CPF rate (%)
          <DecimalInput value={cpfRatePct} step={0.5} min={0} max={50} onChange={setCpfRatePct} />
          <span className="note">
            {age == null ? "Add your date of birth on Me for age-based rates. " : `Age ${age}. `}
            20% at 55 and below; CPF is only due on the first $102,000 of yearly pay.
          </span>
        </label>
      </div>

      <h3>Deductions</h3>
      <div className="tax-form-grid">
        <label className="field">
          Earned income relief
          <DecimalInput value={earnedRelief} step={1} min={0} onChange={setEarnedRelief} />
          <span className="note">$1,000 below 55, $6,000 at 55–59, $8,000 from 60.</span>
        </label>
        <div className="field">
          CPF relief
          <b>{fmt2(est.employeeCpf)}</b>
          <span className="note">Employee CPF on take-home income in the app, plus the CPF on your payslip lines.</span>
        </div>
      </div>
      {others.map((l, i) => (
        <div className="tax-line-row tax-deduction-row" key={i}>
          <select
            value={l.group}
            aria-label="Deduction type"
            onChange={(e) =>
              setOthers(others.map((x, j) => (j === i ? { ...x, group: e.target.value as TaxDeductionGroup } : x)))
            }
          >
            {(Object.keys(GROUP_LABEL) as TaxDeductionGroup[]).map((g) => (
              <option key={g} value={g}>
                {GROUP_LABEL[g]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={l.label}
            placeholder="e.g. SRS contributions"
            onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
          />
          <DecimalInput
            value={l.amount}
            step={0.01}
            aria-label="Deduction amount"
            onChange={(n) => setOthers(others.map((x, j) => (j === i ? { ...x, amount: n } : x)))}
          />
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setOthers(others.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => setOthers([...others, { group: "relief", label: "", amount: 0 }])}
      >
        + Deduction line
      </button>
      <p className="note">
        Carried over from YA {latest?.yearOfAssessment ?? "—"} where you had them. Donations to IPCs
        are deducted at 2.5× the amount given. Reliefs are capped at {fmt2(RELIEF_CAP)} in total.
      </p>
      <label className="field" style={{ maxWidth: 240 }}>
        Rebate
        <DecimalInput value={rebate} step={0.01} min={0} onChange={setRebate} />
      </label>

      <div className="grid g3 tax-notice" style={{ marginTop: 16 }}>
        <div className="stat">
          <div className="lbl">Income</div>
          <div className="val">{fmt2(est.income)}</div>
          {est.employeeCpf > 0 ? (
            <div className="note">incl. {fmt2(est.employeeCpf)} employee CPF</div>
          ) : null}
        </div>
        <div className="stat">
          <div className="lbl">Deductions</div>
          <div className="val">{fmt2(est.deductions)}</div>
          {est.reliefsCapped ? <div className="note">Reliefs capped at {fmt2(RELIEF_CAP)}</div> : null}
        </div>
        <div className="stat">
          <div className="lbl">Chargeable income</div>
          <div className="val">{fmt2(est.chargeable)}</div>
        </div>
      </div>

      <div className="card tax-box" style={{ marginTop: 12 }}>
        <table className="tax-lines">
          <tbody>
            <tr className="tax-group">
              <td colSpan={2}>Tax computation</td>
            </tr>
            {est.computation.length === 0 ? (
              <tr className="tax-sub">
                <td>No tax on the first $20,000</td>
                <td className="num">{fmt2(0)}</td>
              </tr>
            ) : (
              est.computation.map((l, i) => (
                <tr key={i} className="tax-sub">
                  <td>{l.label}</td>
                  <td className="num">{fmt2(l.tax)}</td>
                </tr>
              ))
            )}
            {est.rebate > 0 ? (
              <tr className="tax-sub">
                <td>Less: rebate</td>
                <td className="num">−{fmt2(est.rebate)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <div className="tax-payable">
          <div className="note">Estimated tax for YA {ya}</div>
          <div className="val">{fmt2(est.tax)}</div>
          <div className="note">≈ {fmt2(est.monthly)} a month over 12 GIRO instalments</div>
        </div>
      </div>
      {showSaver ? (
        <div ref={saverRef} className="tax-saver-anchor">
          <TaxSaver
            input={estimateInput}
            sa={sa}
            ma={ma}
            onApply={(lines) => setOthers((prev) => [...prev.filter((l) => l.amount > 0 || l.label), ...lines])}
          />
        </div>
      ) : null}
      {!anyTaxable && !loading ? (
        <p className="note">Tick at least one taxable income category to see an estimate.</p>
      ) : null}

      <div className="toolbar" style={{ marginTop: 16 }}>
        <button
          type="button"
          className="btn"
          disabled={saving || exists || !anyTaxable}
          onClick={saveDraft}
          title={exists ? `YA ${ya} is already saved` : undefined}
        >
          {saving ? "Saving…" : `Save as YA ${ya}`}
        </button>
        <button type="button" className="btn ghost" onClick={onClose} disabled={saving}>
          Close
        </button>
        <span className="note">
          {exists
            ? `YA ${ya} is already saved — edit it there.`
            : "Saves this estimate as a YA with no payment plan; update it from your notice of assessment."}
        </span>
      </div>
    </div>
  );
}
