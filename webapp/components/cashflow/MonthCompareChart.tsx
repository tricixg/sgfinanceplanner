"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MonthStepper } from "@/components/dashboard/MonthStepper";
import type { StackedItem } from "@/components/spending/stacked-series";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { monthYear, periodLabel, rangeWindow } from "@/lib/dashboard/cashflow";
import type { DomainEventName } from "@/lib/events/domain-events";
import { addMonthsYm } from "@/lib/finance/calendar";
import { fmt } from "@/lib/finance/helpers";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { buildMonthCompareRows } from "./month-compare";

export type MonthCompareData = {
  monthly: { ym: string; byCategory: StackedItem[] }[];
  colorFor: (id: string, label: string) => string;
};

type Props<T> = {
  title: string;
  /** What the amounts are, for the empty state ("No income in …"). */
  noun: string;
  /** Prefix for log lines. */
  logName: string;
  /** Fetch the two months ending at `ym`. Must be stable: a new function means different data, and refetches. */
  fetchMonths: (ym: string) => Promise<T>;
  /** Pick the figures to draw from a response. Must be stable. */
  select: (data: T) => MonthCompareData;
  /** Events that make the loaded figures out of date. */
  events: DomainEventName[];
};

function changeText(change: number | null): string {
  if (change === null) return "new this month";
  const pct = Math.round(change * 100);
  if (pct === 0) return "no change";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}

/** One month's total per category, with a marker for the month before; steps month by month. */
export function MonthCompareChart<T>({ title, noun, logName, fetchMonths, select, events }: Props<T>) {
  const [todayYmd] = useState(() => sgtTodayYmd());
  const currentYm = todayYmd.slice(0, 7);
  const [ym, setYm] = useState(currentYm);
  const [loaded, setLoaded] = useState<{ ym: string; source: unknown; data: T } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const cacheRef = useRef<{ source: unknown; byYm: Map<string, T> }>({ source: null, byYm: new Map() });
  const requestRef = useRef(0);
  /** Row whose tooltip is showing (hover, keyboard focus or tap). */
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Only the latest request may update the card: ignore a slow response for a
    // month the user has stepped away from, or from before a save.
    const request = ++requestRef.current;
    if (cacheRef.current.source !== fetchMonths) {
      cacheRef.current = { source: fetchMonths, byYm: new Map() };
    }
    const cache = cacheRef.current.byYm;
    setError("");
    const cached = cache.get(ym);
    if (cached !== undefined) {
      setLoaded({ ym, source: fetchMonths, data: cached });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchMonths(ym);
      if (requestRef.current !== request) return;
      cache.set(ym, data);
      setLoaded({ ym, source: fetchMonths, data });
      console.info(`[${logName}] loaded`, { ym });
    } catch (e) {
      console.error(`[${logName}] load failed`, e);
      if (requestRef.current === request) setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  }, [fetchMonths, logName, ym]);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent(events, () => {
    cacheRef.current.byYm.clear();
    void load();
  });

  const prevYm = addMonthsYm(ym, -1);
  const prevShort = monthYear(prevYm).split(" ")[0];
  const label = periodLabel(rangeWindow("month", currentYm, ym), todayYmd);

  const view = useMemo(() => {
    // The previous response can hold this month but not the one before it, which
    // would show as $0, so wait for this month's own response.
    if (!loaded || loaded.ym !== ym || loaded.source !== fetchMonths) return null;
    const { monthly, colorFor } = select(loaded.data);
    const chosen = monthly.find((m) => m.ym === ym);
    const before = monthly.find((m) => m.ym === prevYm);
    if (!chosen) return null;
    return { ...buildMonthCompareRows(chosen.byCategory, before?.byCategory ?? []), colorFor };
  }, [loaded, fetchMonths, select, ym, prevYm]);

  const pct = (n: number, scale: number) => (scale > 0 ? (n / scale) * 100 : 0);

  return (
    <div className="card month-compare" style={{ marginBottom: 16 }}>
      <div className="month-compare-head">
        <h3 style={{ margin: 0 }}>{title}</h3>
        <MonthStepper ym={ym} currentYm={currentYm} label={label} onChange={setYm} />
      </div>
      <p className="note month-compare-caption">
        Bars are {monthYear(ym)}; the <span className="month-compare-key" aria-hidden="true" /> marker
        is {monthYear(prevYm)}.
      </p>

      {error && !view ? (
        <p className="note">
          {error}{" "}
          <button type="button" className="btn sm" onClick={() => void load()}>
            Retry
          </button>
        </p>
      ) : !view ? (
        <p className="loading">Loading {monthYear(ym)}…</p>
      ) : view.rows.length === 0 ? (
        <p className="note">
          No {noun} in {monthYear(ym)} or {monthYear(prevYm)}.
        </p>
      ) : (
        <ul className="month-compare-rows" aria-busy={loading}>
          {view.rows.map((r) => {
            const text = `${r.label}: ${fmt(r.amount)} in ${monthYear(ym)}, ${fmt(
              r.prevAmount
            )} in ${monthYear(prevYm)} (${changeText(r.change)})`;
            const endPct = pct(Math.max(r.amount, r.prevAmount), view.scale);
            const barPct = pct(r.amount, view.scale);
            const active = activeId === r.id;
            return (
              <li
                key={r.id}
                className={`month-compare-row${active ? " is-active" : ""}`}
                aria-label={text}
                tabIndex={0}
                onMouseEnter={() => setActiveId(r.id)}
                onMouseLeave={() => setActiveId((id) => (id === r.id ? null : id))}
                onFocus={() => setActiveId(r.id)}
                onBlur={() => setActiveId((id) => (id === r.id ? null : id))}
                onClick={() => setActiveId((id) => (id === r.id ? null : r.id))}
              >
                <span className="month-compare-label">{r.label}</span>
                <span className="month-compare-track">
                  {r.amount > 0 ? (
                    <i
                      className="month-compare-bar"
                      style={{
                        width: `${pct(r.amount, view.scale)}%`,
                        background: view.colorFor(r.id, r.label),
                      }}
                    />
                  ) : null}
                  {r.prevAmount > 0 ? (
                    <i
                      className="month-compare-marker"
                      style={{ left: `${pct(r.prevAmount, view.scale)}%` }}
                    />
                  ) : null}
                  {/* Values sit just past whichever ends further right: the bar or the marker. */}
                  <span className="month-compare-val" style={{ left: `${endPct}%` }}>
                    <b>{fmt(r.amount)}</b>
                    <span className="month-compare-prev">
                      {prevShort} {fmt(r.prevAmount)}
                    </span>
                  </span>
                  {active ? (
                    <span
                      className={`month-compare-tip${barPct > 55 ? " is-flipped" : ""}`}
                      style={{ left: `${barPct}%` }}
                      role="tooltip"
                    >
                      <b>{r.label}</b>
                      <span>
                        {monthYear(ym)} <b>{fmt(r.amount)}</b>
                      </span>
                      <span>
                        {monthYear(prevYm)} {fmt(r.prevAmount)} · {changeText(r.change)}
                      </span>
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
