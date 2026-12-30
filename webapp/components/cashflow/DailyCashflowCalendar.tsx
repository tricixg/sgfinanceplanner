"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { MonthStepper } from "@/components/dashboard/MonthStepper";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { monthYear, periodLabel, rangeWindow } from "@/lib/dashboard/cashflow";
import { fetchJson } from "@/lib/fetch-json";
import { fmt, fmt2 } from "@/lib/finance/helpers";
import type { IncomeAnalyticsBundle } from "@/lib/income/analytics";
import type { SpendingAnalyticsBundle } from "@/lib/spending/analytics";
import type { SpendingScope } from "@/lib/spending/bucket-spend";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { daysInMonth, shortDate, weekdayMon0 } from "@/lib/travel/dashboard";

type Props = {
  scope: SpendingScope;
  includeReimbursements: boolean;
};

type MonthData = {
  key: string;
  spending: SpendingAnalyticsBundle;
  income: IncomeAnalyticsBundle;
  trueIncome: IncomeAnalyticsBundle;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Whole dollars, so amounts fit a phone-width day cell. */
function cellAmount(n: number): string {
  return n < 1 ? "<$1" : fmt(n);
}

function dayHref(ymd: string): string {
  return `/transactions?${new URLSearchParams({ dateFrom: ymd, dateTo: ymd, back: "/past-cashflow" })}`;
}

async function loadMonth(key: string, ym: string, scope: SpendingScope): Promise<MonthData> {
  const base = { throughYm: ym, months: "1" };
  const [spend, inc] = await Promise.all([
    fetchJson<{ analytics?: SpendingAnalyticsBundle; error?: string }>(
      `/api/spending/analytics?${new URLSearchParams({ ...base, scope })}`,
      { credentials: "include" }
    ),
    fetchJson<{
      analytics?: IncomeAnalyticsBundle;
      analyticsTrueIncome?: IncomeAnalyticsBundle;
      error?: string;
    }>(`/api/income/analytics?${new URLSearchParams(base)}`, { credentials: "include" }),
  ]);
  if (!spend.res.ok) throw new Error(spend.data.error ?? "Failed to load spending");
  if (!inc.res.ok) throw new Error(inc.data.error ?? "Failed to load income");
  if (!spend.data.analytics || !inc.data.analytics || !inc.data.analyticsTrueIncome) {
    throw new Error("No analytics returned");
  }
  return {
    key,
    spending: spend.data.analytics,
    income: inc.data.analytics,
    trueIncome: inc.data.analyticsTrueIncome,
  };
}

/** Month calendar of each day's income and expenses; a day links to its transactions. */
export function DailyCashflowCalendar({ scope, includeReimbursements }: Props) {
  const [today] = useState(() => sgtTodayYmd());
  const currentYm = today.slice(0, 7);
  const [ym, setYm] = useState(currentYm);
  const [data, setData] = useState<MonthData | null>(null);
  const [error, setError] = useState("");
  const cacheRef = useRef(new Map<string, MonthData>());
  const requestRef = useRef(0);
  const key = `${scope}:${ym}`;

  const load = useCallback(async () => {
    // Only the newest request may update the card: the user may have stepped on, or saved something.
    const request = ++requestRef.current;
    setError("");
    const cached = cacheRef.current.get(key);
    if (cached) {
      setData(cached);
      return;
    }
    try {
      const loaded = await loadMonth(key, ym, scope);
      if (requestRef.current !== request) return;
      cacheRef.current.set(key, loaded);
      setData(loaded);
      console.info("[DailyCashflowCalendar] loaded", { ym, scope });
    } catch (e) {
      console.error("[DailyCashflowCalendar] load failed", e);
      if (requestRef.current === request) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    }
  }, [key, scope, ym]);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent(
    ["expense:changed", "budget:changed", "cards:changed", "savings:changed", "accounts:changed"],
    () => {
      cacheRef.current.clear();
      void load();
    }
  );

  // Never show another month's figures under this month's dates.
  const shown = data?.key === key ? data : null;
  const income = shown ? (includeReimbursements ? shown.income : shown.trueIncome) : null;
  const incomeTotal = income?.monthly[0]?.total ?? 0;
  const spendTotal = shown?.spending.monthly[0]?.total ?? 0;
  const balance = incomeTotal - spendTotal;
  const total = (n: number) => (shown ? fmt2(n) : "—");

  const [year, month] = ym.split("-").map(Number) as [number, number];
  const lead = weekdayMon0(`${ym}-01`);
  const label = periodLabel(rangeWindow("month", currentYm, ym), today);

  return (
    <div className="card daily-cal" style={{ marginBottom: 16 }}>
      <div className="month-compare-head">
        <h3 style={{ margin: 0 }}>Daily income and expenses</h3>
        <MonthStepper ym={ym} currentYm={currentYm} label={label} onChange={setYm} />
      </div>

      {error ? (
        <p className="note" role="alert">
          {error}{" "}
          <button type="button" className="btn sm" onClick={() => void load()}>
            Retry
          </button>
        </p>
      ) : null}

      <div className="daily-cal-grid" aria-busy={!shown && !error}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="daily-cal-wd" aria-hidden="true">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {Array.from({ length: daysInMonth(year, month) }, (_, i) => {
          const ymd = `${ym}-${String(i + 1).padStart(2, "0")}`;
          const dayIn = income?.daily[ymd] ?? 0;
          const dayOut = shown?.spending.daily[ymd] ?? 0;
          const className = `daily-cal-day${ymd === today ? " is-today" : ""}`;
          const number = <span className="daily-cal-num">{i + 1}</span>;
          if (!dayIn && !dayOut) {
            return (
              <div key={ymd} className={className}>
                {number}
              </div>
            );
          }
          const text = [
            shortDate(ymd),
            dayIn ? `income ${fmt2(dayIn)}` : "",
            dayOut ? `expenses ${fmt2(dayOut)}` : "",
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <Link
              key={ymd}
              href={dayHref(ymd)}
              prefetch={false}
              className={className}
              title={text}
              aria-label={`${text}. View transactions`}
            >
              {number}
              {dayIn ? <span className="daily-cal-amt pos">{cellAmount(dayIn)}</span> : null}
              {dayOut ? <span className="daily-cal-amt neg">{cellAmount(dayOut)}</span> : null}
            </Link>
          );
        })}
      </div>

      <dl className="daily-cal-totals">
        <div>
          <dt>Income</dt>
          <dd className="pos">{total(incomeTotal)}</dd>
        </div>
        <div>
          <dt>Expenses</dt>
          <dd className="neg">{total(spendTotal)}</dd>
        </div>
        <div>
          <dt>Balance</dt>
          <dd>
            {balance < 0 ? "-" : ""}
            {total(Math.abs(balance))}
          </dd>
        </div>
      </dl>
      {scope === "discretionary" ? (
        <p className="note" style={{ margin: "10px 0 0" }}>
          Expenses and balance for {monthYear(ym)} count discretionary spend only. Set View to All
          spending to include bills and other fixed costs.
        </p>
      ) : null}
    </div>
  );
}
