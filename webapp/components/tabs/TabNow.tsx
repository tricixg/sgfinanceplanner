"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DashboardState } from "@/lib/types";
import type { SavingsSnapshot } from "@/lib/savings/types";
import {
  buildMonths,
  stableTakeHome,
  totalLoanLoadForMonth,
  budgetFixedTotal,
  budgetSpendTotal,
  computedIlpMonthly,
  computedInsuranceMonthly,
  COMPUTED_DEBT_LABEL,
  COMPUTED_ILP_LABEL,
  COMPUTED_INSURANCE_LABEL,
} from "@/lib/finance";
import { currentYm, fmt, fmt2, formatMonthLabel } from "@/lib/finance/helpers";
import { budgetLinesForMonth } from "@/lib/finance/budget";
import { ChartBox } from "@/components/ChartBox";
import { FLOW_COLORS } from "@/lib/finance/category-colors";
import type { ChartOptions } from "chart.js";
import { fetchJsonEarly } from "@/lib/early-fetch";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { notifySaveFailed } from "@/lib/ui/notify";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
  savings?: SavingsSnapshot | null;
  authEnabled?: boolean;
};

/** Months of actual extra income the Now table shows. */
export const NOW_ADDITIVE_MONTHS = 5;

/** The Now tab's extra-income request; NowRoute starts it early with the same URL (PERF-03). */
export function nowAdditiveIncomeUrl(startYm: string): string {
  const qs = new URLSearchParams({ startYm, count: String(NOW_ADDITIVE_MONTHS) });
  return `/api/cashflow/additive-income?${qs}`;
}

export function TabNow({ state: S, setState, savings, authEnabled = false }: Props) {
  const appData = useContext(AppDataContext);
  const [startYmDraft, setStartYmDraft] = useState(S.cashflowStartYm);
  const [savingStartYm, setSavingStartYm] = useState(false);
  const startYm = S.cashflowStartYm;
  const [additiveByYm, setAdditiveByYm] = useState<Record<string, number>>({});
  const [actualBaselineByYm, setActualBaselineByYm] = useState<Record<string, number>>({});

  // On mount the view moves to the current month (effect below). Until that lands, a request
  // for the saved start month would only be thrown away, so it is not made (PERF-03).
  const movingToCurrentMonthRef = useRef(S.cashflowStartYm !== currentYm());
  // Only the response for the month on screen is applied, whichever request finishes last.
  const startYmRef = useRef(startYm);
  startYmRef.current = startYm;

  const loadAdditive = useCallback(async () => {
    if (!authEnabled || !startYm) return;
    if (movingToCurrentMonthRef.current && startYm !== currentYm()) return;
    const { res, data } = await fetchJsonEarly<{
      byYm?: Record<string, number>;
      baselineByYm?: Record<string, number>;
    }>(nowAdditiveIncomeUrl(startYm));
    if (startYm !== startYmRef.current) return;
    if (res.ok && data.byYm) {
      setAdditiveByYm(data.byYm);
      console.info("[TabNow] additive income loaded", data.byYm);
    }
    if (res.ok && data.baselineByYm) {
      setActualBaselineByYm(data.baselineByYm);
      console.info("[TabNow] actual baseline income loaded", data.baselineByYm);
    }
  }, [authEnabled, startYm]);

  useEffect(() => {
    void loadAdditive();
  }, [loadAdditive]);

  useDomainEvent("savings:changed", () => {
    void loadAdditive();
    console.info("[TabNow] additive reload from savings:changed", { startYm });
  });

  useEffect(() => {
    setStartYmDraft(S.cashflowStartYm);
  }, [S.cashflowStartYm]);

  useEffect(() => {
    const ym = currentYm();
    movingToCurrentMonthRef.current = false;
    if (S.cashflowStartYm === ym) return;
    setStartYmDraft(ym);
    setState((p) => ({ ...p, cashflowStartYm: ym }));
    console.info("[TabNow] defaulted cashflowStartYm on load", { ym });
    // intentionally runs once on mount; per request default view starts at current month
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = buildMonths(S, startYm, 5, savings, additiveByYm, actualBaselineByYm);
  const newCash = stableTakeHome(S);
  const firstYm = rows[0]?.ym ?? startYm;
  const lastYm = rows[rows.length - 1]?.ym ?? startYm;
  const loadFirst = totalLoanLoadForMonth(S.loans, S.otherLoans ?? [], firstYm);
  const loadLast = totalLoanLoadForMonth(S.loans, S.otherLoans ?? [], lastYm);

  const chartData = useMemo(
    () => ({
      labels: rows.map((r) => r.m),
      datasets: [
        {
          label: "Baseline (salary)",
          data: rows.map((r) => r.incomeBaseline),
          backgroundColor: FLOW_COLORS.salary,
          stack: "inflows",
          order: 2,
        },
        {
          label: "Additional income",
          data: rows.map((r) => r.incomeAdditive),
          backgroundColor: FLOW_COLORS.additionalIncome,
          stack: "inflows",
          order: 2,
        },
        {
          label: "Fixed obligations",
          data: rows.map((r) => -r.fixed),
          backgroundColor: FLOW_COLORS.fixed,
          stack: "outflows",
          order: 2,
        },
        {
          label: "Loan instalments",
          data: rows.map((r) => -r.loans),
          backgroundColor: FLOW_COLORS.loans,
          stack: "outflows",
          order: 2,
        },
        {
          label: "Variable spend",
          data: rows.map((r) => -r.spend),
          backgroundColor: FLOW_COLORS.variable,
          stack: "outflows",
          order: 2,
        },
        {
          label: "ILP premiums",
          data: rows.map((r) => -r.ilp),
          backgroundColor: FLOW_COLORS.ilp,
          stack: "outflows",
          order: 2,
        },
        {
          label: "Insurance premiums",
          data: rows.map((r) => -r.insurance),
          backgroundColor: FLOW_COLORS.insurance,
          stack: "outflows",
          order: 2,
        },
        {
          label: "Net",
          data: rows.map((r) => r.net),
          type: "line" as const,
          borderColor: FLOW_COLORS.line,
          backgroundColor: FLOW_COLORS.line,
          borderWidth: 2.5,
          pointRadius: 4,
          tension: 0.2,
          order: 1,
        },
      ],
    }),
    [rows]
  );

  const chartOpts: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (c) =>
            (c.dataset.label ?? "") + ": " + fmt(Math.abs(Number(c.raw))),
        },
      },
    },
    scales: {
      x: { stacked: true, grid: { display: false } },
      y: {
        stacked: true,
        grid: { color: "#e6dfca" },
        ticks: {
          callback: (v) => "$" + (Number(v) / 1000).toFixed(1) + "k",
        },
      },
    },
  };

  const midYm = rows[2]?.ym ?? firstYm;
  const midLoans = totalLoanLoadForMonth(S.loans, S.otherLoans ?? [], midYm);
  const items: [string, number][] = [
    ...budgetLinesForMonth(S, midYm)
      .filter((b) => b.type !== "save" && b.type !== "invest")
      .map((b) => [b.cat, b.amt] as [string, number]),
    [COMPUTED_DEBT_LABEL, midLoans],
    [COMPUTED_ILP_LABEL, computedIlpMonthly(S)],
    [COMPUTED_INSURANCE_LABEL, computedInsuranceMonthly(S)],
  ];
  let spent = 0;

  const rangeLabel = `${formatMonthLabel(firstYm)} – ${formatMonthLabel(lastYm)}`;

  return (
    <section className="panel on">
      <div className="ctrl">
        <label>
          Start month
          <input
            type="month"
            value={startYmDraft}
            onChange={(e) => {
              const v = e.target.value;
              if (v) {
                setStartYmDraft(v);
                console.info("[TabNow] cashflowStartYm draft", v);
              }
            }}
          />
        </label>
        <button
          type="button"
          className="btn sm"
          disabled={savingStartYm || startYmDraft === startYm}
          onClick={() => {
            void (async () => {
              setSavingStartYm(true);
              try {
                if (appData?.configured) {
                  await appData.saveProfile({ cashflowStartYm: startYmDraft });
                } else {
                  setState((p) => ({ ...p, cashflowStartYm: startYmDraft }));
                }
                console.info("[TabNow] cashflowStartYm saved", startYmDraft);
              } catch (e) {
                console.error("[TabNow] cashflowStartYm save failed", e);
                notifySaveFailed("the cashflow start month", e);
              } finally {
                setSavingStartYm(false);
              }
            })();
          }}
        >
          {savingStartYm ? "Saving…" : "Save"}
        </button>
      </div>

      <div className="grid g3">
        <div className="stat accent">
          <div className="lbl">Monthly baseline</div>
          <div className="val">{fmt(newCash)}</div>
          <div className="note">Gross − CPF (ME tab)</div>
        </div>
        <div className="stat">
          <div className="lbl">Budget outflows / mo</div>
          <div className="val">{fmt(
              rows[0]
                ? rows[0].fixed + rows[0].spend
                : budgetFixedTotal(S) + budgetSpendTotal(S)
            )}</div>
          <div className="note">Fixed + spend categories</div>
        </div>
        <div className="stat">
          <div className="lbl">Loan instalments (window)</div>
          <div className="val">{fmt(loadFirst)} → {fmt(loadLast)}</div>
          <div className="note">{rangeLabel}</div>
        </div>
      </div>

      <h2>Month-by-month cashflow · {rangeLabel}</h2>
      <div className="card">
        <ChartBox type="bar" data={chartData} options={chartOpts} />
        <div className="legend">
          <span><i className="dot" style={{ background: FLOW_COLORS.salary }} />Baseline income (salary)</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.additionalIncome }} />Additional income</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.fixed }} />Fixed obligations</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.loans }} />Loan instalments</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.variable }} />Variable spend</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.ilp }} />ILP premiums</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.insurance }} />Insurance premiums</span>
          <span><i className="dot" style={{ background: FLOW_COLORS.line }} />Net position</span>
        </div>
      </div>

      <div className="card table-scroll cashflow-table-scroll">
        <table>
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">Cash in</th>
              <th className="cashflow-sep-inout num">Fixed</th>
              <th className="num">Loans</th>
              <th className="num">Spend</th>
              <th className="num">Insurance</th>
              <th className="num">ILP</th>
              <th className="cashflow-sep-outnet num">Net</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ym}>
                <td>{r.m}</td>
                <td className="num">
                  {fmt(r.income)}
                  {r.incomeIsActual ? (
                    <span className="note" style={{ marginLeft: 4 }}>
                      actual
                    </span>
                  ) : null}
                </td>
                <td className="num cashflow-sep-inout">{fmt(r.fixed)}</td>
                <td className="num">{fmt(r.loans)}</td>
                <td className="num">{fmt(r.spend)}</td>
                <td className="num">{fmt(r.insurance)}</td>
                <td className="num">{fmt(r.ilp)}</td>
                <td className={`num cashflow-sep-outnet ${r.net >= 0 ? "pos" : "neg"}`}>
                  {r.net >= 0 ? "+" : ""}
                  {fmt(r.net)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="split">
        <div className="card">
          <div className="section-lbl">Where the money goes — mid window month</div>
          {items.map(([k, v]) => {
            spent += v;
            return (
              <div className="minirow" key={k}>
                <span className="k">{k}</span>
                <span className="v">{fmt2(v)}</span>
              </div>
            );
          })}
          <div className="minirow tot">
            <span className="k">Surplus to save / invest</span>
            <span className={`v ${newCash - spent >= 0 ? "pos" : "neg"}`}>
              {fmt2(newCash - spent)}
            </span>
          </div>
        </div>
        <div className="card">
          <div className="section-lbl">Loan load across window</div>
          <div className="minirow">
            <span className="k">{formatMonthLabel(firstYm)}</span>
            <span className="v">{fmt2(loadFirst)} / mo</span>
          </div>
          <div className="minirow">
            <span className="k">{formatMonthLabel(lastYm)}</span>
            <span className="v">{fmt2(loadLast)} / mo</span>
          </div>
          <div className="callout tip" style={{ marginBottom: 0 }}>
            <span className="ico">Tip</span>
            Every loan that ends frees cash with no effort. Direct early surplus at an
            emergency buffer of 3–6 months&apos; expenses.
          </div>
        </div>
      </div>
    </section>
  );
}
