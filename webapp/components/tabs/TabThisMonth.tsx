"use client";

import { MonthNav } from "@/components/ui/MonthNav";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import type {
  DashboardState,
  RecurringInvestment,
  RecurringSubscription,
} from "@/lib/types";
import {
  normalizeCardStatementAmountEntries,
  type CardStatementAmountEntry,
} from "@/lib/credit-cards/card-statements/calendar-amounts";
import { sumStatementBalancesFromCycles } from "@/lib/finance/calendar-cards";
import {
  addMonthsYm,
  attachEventsToGrid,
  buildMonthGrid,
  getCalendarEvents,
} from "@/lib/finance/calendar";
import {
  buildCardCyclesForMonth,
  type CalendarCardSchedule,
} from "@/lib/finance/build-calendar-cycles";
import {
  currentYm,
  effectiveCalendarDay,
  fmt,
  fmt2,
  formatMonthLabel,
} from "@/lib/finance/helpers";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { annualFeeEvents, type FeeCard } from "@/lib/cards/annual-fee";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function TabThisMonth({ state: S }: Props) {
  const [viewYm, setViewYm] = useState(currentYm);
  const [subscriptions, setSubscriptions] = useState<RecurringSubscription[]>([]);
  const [investments, setInvestments] = useState<RecurringInvestment[]>([]);
  const [statementEntries, setStatementEntries] = useState<
    CardStatementAmountEntry[] | null
  >(null);
  const [calendarCards, setCalendarCards] = useState<CalendarCardSchedule[]>([]);
  const [feeCards, setFeeCards] = useState<FeeCard[]>([]);
  const [feesFailed, setFeesFailed] = useState(false);
  const todayYm = currentYm();
  const todayDay = new Date().getDate();

  const loadCalendarAmounts = useCallback(async () => {
    const { res, data } = await fetchJson<{
      configured?: boolean;
      entries?: CardStatementAmountEntry[];
      cards?: CalendarCardSchedule[];
      error?: string;
    }>("/api/credit-cards/calendar", { credentials: "include" });
      if (res.ok && data.configured) {
        const cards = data.cards ?? [];
        setStatementEntries(
          normalizeCardStatementAmountEntries(data.entries ?? [], cards)
        );
        setCalendarCards(cards);
      console.info("[TabThisMonth] calendar amounts loaded", {
        entries: data.entries?.length ?? 0,
        cards: data.cards?.length ?? 0,
      });
    } else {
      console.warn("[TabThisMonth] calendar amounts load failed", data.error);
      setStatementEntries([]);
      setCalendarCards([]);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [subsRes, investRes, calendarRes] = await Promise.all([
        fetchJson<{
          items?: RecurringSubscription[];
          subscriptions?: RecurringSubscription[];
          error?: string;
        }>("/api/recurring-subscriptions", { credentials: "include" }),
        fetchJson<{
          items?: RecurringInvestment[];
          error?: string;
        }>("/api/recurring-investments", { credentials: "include" }),
        fetchJson<{
          configured?: boolean;
          entries?: CardStatementAmountEntry[];
          cards?: CalendarCardSchedule[];
          error?: string;
        }>("/api/credit-cards/calendar", { credentials: "include" }),
      ]);
      if (cancelled) return;

      const subsData = subsRes.data;
      const list = subsData.items ?? subsData.subscriptions ?? [];
      if (subsRes.res.ok) {
        setSubscriptions(list);
        console.info("[TabThisMonth] subscriptions loaded", list.length);
      } else {
        console.warn("[TabThisMonth] subscriptions load failed", subsData.error);
        setSubscriptions([]);
      }

      const investData = investRes.data;
      const investList = investData.items ?? [];
      if (investRes.res.ok) {
        setInvestments(investList);
        console.info("[TabThisMonth] recurring investments loaded", investList.length);
      } else {
        console.warn("[TabThisMonth] recurring investments load failed", investData.error);
        setInvestments([]);
      }

      const calData = calendarRes.data;
      if (calendarRes.res.ok && calData.configured) {
        const cards = calData.cards ?? [];
        setStatementEntries(
          normalizeCardStatementAmountEntries(calData.entries ?? [], cards)
        );
        setCalendarCards(cards);
        console.info("[TabThisMonth] calendar amounts loaded", {
          entries: calData.entries?.length ?? 0,
          cards: cards.length,
        });
      } else {
        console.warn("[TabThisMonth] calendar amounts load failed", calData.error);
        setStatementEntries([]);
        setCalendarCards([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAnnualFees = useCallback(async () => {
    try {
      const { res, data } = await fetchJson<{ cards?: FeeCard[]; error?: string }>(
        "/api/credit-cards/annual-fees",
        { credentials: "include" }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to load annual fees");
      setFeeCards(data.cards ?? []);
      setFeesFailed(false);
    } catch (e) {
      console.error("[TabThisMonth] annual fees load failed", e);
      setFeesFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadAnnualFees();
  }, [loadAnnualFees]);

  useDomainEvent("cards:changed", () => void loadAnnualFees());

  useDomainEvent(
    ["expense:changed", "cards:changed"],
    () => {
      console.info("[TabThisMonth] refresh calendar amounts after domain event");
      void loadCalendarAmounts();
    }
  );

  useEffect(() => {
    const onFocus = () => {
      console.info("[TabThisMonth] refresh calendar amounts on focus");
      void loadCalendarAmounts();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadCalendarAmounts]);

  const cardCycles = useMemo(() => {
    if (statementEntries === null) return null;
    return buildCardCyclesForMonth(calendarCards, viewYm, statementEntries);
  }, [calendarCards, viewYm, statementEntries]);

  const events = useMemo(
    () =>
      [
        ...getCalendarEvents(
          S,
          viewYm,
          subscriptions,
          cardCycles,
          statementEntries ?? [],
          calendarCards,
          investments
        ),
        ...annualFeeEvents(feeCards, viewYm),
      ].sort((a, b) => a.day - b.day),
    [S, viewYm, subscriptions, cardCycles, statementEntries, calendarCards, investments, feeCards]
  );
  const grid = useMemo(
    () => attachEventsToGrid(buildMonthGrid(viewYm), events),
    [viewYm, events]
  );
  const stmtTotal = useMemo(() => {
    if (!cardCycles) return null;
    return sumStatementBalancesFromCycles(viewYm, cardCycles);
  }, [cardCycles, viewYm]);
  const stmtDueYm = addMonthsYm(viewYm, 1);
  const salaryDayThisMonth = useMemo(
    () => effectiveCalendarDay(S.salaryCreditDay, viewYm),
    [S.salaryCreditDay, viewYm]
  );

  return (
    <section className="panel on">
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="stat accent">
          <div className="lbl">Statement balances (all cards)</div>
          <div className="val">{stmtTotal != null ? fmt(stmtTotal) : "—"}</div>
          <div className="note">
            Statements generated in {formatMonthLabel(viewYm)}
            {stmtTotal != null && stmtTotal > 0
              ? ` · due ${formatMonthLabel(stmtDueYm)}`
              : ""}
          </div>
        </div>
        <div className="stat">
          <div className="lbl">Events this month</div>
          <div className="val">{events.length}</div>
        </div>
        <div className="stat">
          <div className="lbl">Salary credit day</div>
          <div className="val">
            Day {salaryDayThisMonth}
            {salaryDayThisMonth !== S.salaryCreditDay ? (
              <span
                className="note"
                style={{ display: "block", fontSize: "0.7em", lineHeight: 1.3, marginTop: 2 }}
              >
                (day {S.salaryCreditDay} → last day this month)
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="card">
        <MonthNav ym={viewYm} todayYm={todayYm} onChange={setViewYm} />
        <div className="cal-weekdays">
          {WEEKDAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="cal-grid">
          {grid.map((cell, i) => {
            const dayNum = cell.date.getDate();
            const isToday =
              cell.inMonth &&
              viewYm === todayYm &&
              dayNum === todayDay;
            return (
              <div
                key={i}
                className={`cal-day ${cell.inMonth ? "" : "out"} ${isToday ? "today" : ""}`}
              >
                <div className="cal-day-num">{dayNum}</div>
                {cell.events.map((ev, j) => (
                  <span
                    key={j}
                    className={`cal-event ${ev.type}`}
                    title={ev.detail ?? ev.label}
                  >
                    {ev.label}
                    {ev.amount != null && ev.amount > 0
                      ? ` ${fmt2(ev.amount)}`
                      : ""}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
        <div className="cal-legend">
          <span><i style={{ background: "rgba(47,93,58,.3)" }} />Salary</span>
          <span><i style={{ background: "rgba(192,138,46,.3)" }} />Statement</span>
          <span><i style={{ background: "rgba(181,72,46,.2)" }} />Payment due</span>
          <span><i style={{ background: "rgba(61,107,142,.2)" }} />Loan ends</span>
          <span><i style={{ background: "rgba(90,70,120,.25)" }} />Recurring due</span>
          <span><i style={{ background: "rgba(150,60,110,.25)" }} />Annual fee</span>
        </div>
      </div>

      <h2>Upcoming in {formatMonthLabel(viewYm)}</h2>
      {feesFailed ? (
        <p className="note" role="alert">
          Card annual fees couldn&apos;t be loaded, so they may be missing here.{" "}
          <button type="button" className="btn ghost sm" onClick={() => void loadAnnualFees()}>
            Retry
          </button>
        </p>
      ) : null}
      <div className="card">
        {events.length === 0 ? (
          <p style={{ color: "var(--muted)", fontStyle: "italic" }}>
            No events configured for this month.
          </p>
        ) : (
          <table className="cal-upcoming-table">
            <thead>
              <tr>
                <th className="num">Day</th>
                <th>Event</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev, i) => (
                <tr key={i} className={`cal-upcoming-row cal-upcoming-row--${ev.type}`}>
                  <td className="num">{ev.day}</td>
                  <td>{ev.label}</td>
                  <td className="num">
                    {ev.amount != null && ev.amount > 0 ? fmt2(ev.amount) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
