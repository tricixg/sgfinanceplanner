"use client";

import { useMemo } from "react";
import type { PokerStatsFilters, PokerStatsScope } from "@/lib/poker/dashboard";
import {
  buildPokerStats,
  locationBreakdown,
  pokerCompareMonths,
  pokerMonthName,
  type FinancialTotals,
  type PeriodComparison,
  type SessionMetrics,
  type StatsSlice,
} from "@/lib/poker/stats";
import type { PokerDateRangePreset } from "@/lib/poker/date-range";
import { PokerBankrollChart } from "@/components/poker/stats/PokerBankrollChart";
import { PokerProfitBars } from "@/components/poker/stats/PokerProfitBars";
import {
  PokerSessionCards,
  type PokerSessionHandlers,
} from "@/components/poker/stats/PokerSessionCards";
import { PokerStatsLocations } from "@/components/poker/stats/PokerStatsLocations";
import { PokerStatsTournaments } from "@/components/poker/stats/PokerStatsTournaments";
import {
  formatHourly,
  formatHourlyShort,
  formatHours,
  formatPct,
  formatPl,
  formatPlPlain,
  formatPlShort,
  plClass,
  wonPctClass,
} from "@/components/poker/stats/format";

const RANGE_NAME: Record<PokerDateRangePreset, string> = {
  lifetime: "all time",
  past_month: "past month",
  past_3_months: "past 3 months",
  ytd: "this year",
  past_year: "past year",
  custom: "custom dates",
};

type Row<T> = { label: string; text: (v: T) => string; tone?: (v: T) => string };

const MONTH_ROWS: Row<PeriodComparison>[] = [
  { label: "Net profit", text: (m) => formatPlShort(m.netProfit), tone: (m) => plClass(m.netProfit) },
  { label: "Hourly rate", text: (m) => formatHourlyShort(m.hourly), tone: (m) => plClass(m.hourly ?? 0) },
  { label: "ROI", text: (m) => formatPct(m.roi), tone: (m) => plClass(m.roi ?? 0) },
  { label: "Sessions", text: (m) => String(m.sessions) },
  { label: "Hours", text: (m) => formatHours(m.hours) },
];

const BREAKDOWN_ROWS: Row<FinancialTotals & SessionMetrics>[] = [
  { label: "Buy-in", text: (v) => formatPlPlain(v.buyIn) },
  { label: "Cash-out / won", text: (v) => formatPlPlain(v.cashOut) },
  { label: "Net profit", text: (v) => formatPl(v.netProfit), tone: (v) => plClass(v.netProfit) },
  { label: "$/h", text: (v) => formatHourly(v.hourly), tone: (v) => plClass(v.hourly ?? 0) },
  { label: "ROI", text: (v) => formatPct(v.roi), tone: (v) => plClass(v.roi ?? 0) },
  { label: "Winning sessions", text: (v) => formatPct(v.wonPct), tone: (v) => wonPctClass(v.wonPct) },
  { label: "Sessions", text: (v) => String(v.sessions) },
  { label: "Hours", text: (v) => formatHours(v.hours) },
  { label: "Avg buy-in", text: (v) => (v.avgBuyIn != null ? formatPlPlain(v.avgBuyIn) : "—") },
  {
    label: "Avg profit",
    text: (v) => (v.avgProfit != null ? formatPl(v.avgProfit) : "—"),
    tone: (v) => plClass(v.avgProfit ?? 0),
  },
];

const SLICES: { id: StatsSlice; label: string }[] = [
  { id: "cash_game", label: "Cash" },
  { id: "tournament", label: "Tournament" },
  { id: "all", label: "Total" },
];

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="poker-kpi">
      <span className="poker-kpi-label">{label}</span>
      <span className={`poker-kpi-value ${tone ?? ""}`}>{value}</span>
      <span className="poker-kpi-label">{sub}</span>
    </div>
  );
}

type Props = {
  scope: PokerStatsScope;
  filters: PokerStatsFilters;
  onLocation: (location: string) => void;
  onViewSessions: () => void;
  handlers: PokerSessionHandlers;
};

export function PokerStatsDashboard({
  scope,
  filters,
  onLocation,
  onViewSessions,
  handlers,
}: Props) {
  const stats = useMemo(() => buildPokerStats(scope.sessions), [scope.sessions]);
  const monthCompare = useMemo(
    () => buildPokerStats(scope.anyPeriod).overview.monthCompare,
    [scope.anyPeriod]
  );
  const locations = useMemo(() => locationBreakdown(scope.anyLocation), [scope.anyLocation]);
  const { currentYm, previousYm } = pokerCompareMonths();
  const { financial, metrics, games } = stats.overview;
  const all = metrics.all;

  return (
    <div className="poker-dash">
      <div className="poker-kpis">
        <div className="poker-kpi poker-kpi--main">
          <span className="poker-kpi-label">Net profit, {RANGE_NAME[filters.range.preset]}</span>
          <span className="poker-kpi-value">{formatPlShort(all.netProfit)}</span>
          <span className="poker-kpi-label">
            ${Math.round(financial.all.buyIn).toLocaleString("en-US")} in, $
            {Math.round(financial.all.cashOut).toLocaleString("en-US")} out
          </span>
        </div>
        <Kpi
          label="Hourly rate"
          value={formatHourlyShort(all.hourly)}
          tone={plClass(all.hourly ?? 0)}
          sub={all.hours > 0 ? `${formatHours(all.hours)} played` : "no hours logged"}
        />
        <Kpi label="ROI" value={formatPct(all.roi)} tone={plClass(all.roi ?? 0)} sub="on total buy-ins" />
        <Kpi
          label="Winning sessions"
          value={formatPct(all.wonPct)}
          sub={`${Math.round(((all.wonPct ?? 0) / 100) * all.sessions)} of ${all.sessions}`}
        />
        <Kpi
          label="Sessions"
          value={String(all.sessions)}
          sub={`${metrics.cash_game.sessions} cash, ${metrics.tournament.sessions} tourney`}
        />
      </div>

      <div className="poker-dash-row">
        <PokerBankrollChart sessions={scope.sessions} sessionType={filters.sessionType} />
        <section className="card">
          <h3>This month vs last month</h3>
          <p className="poker-dash-read">Ignores the period filter</p>
          <div className="table-scroll poker-dash-table">
            <table>
              <thead>
                <tr>
                  <th aria-label="Measure" />
                  <th className="num">{pokerMonthName(currentYm)}</th>
                  <th className="num">{pokerMonthName(previousYm)}</th>
                </tr>
              </thead>
              <tbody>
                {MONTH_ROWS.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    {[monthCompare.current, monthCompare.previous].map((m, i) => (
                      <td key={i} className={`num ${row.tone?.(m) ?? ""}`}>
                        {row.text(m)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="poker-dash-row">
        <PokerProfitBars sessions={scope.sessions} />
        <PokerStatsLocations
          locations={locations}
          selected={filters.location}
          onSelect={onLocation}
        />
      </div>

      <div className="poker-dash-row">
        {games.length > 0 ? (
          <section className="card">
            <h3>Cash games by stakes</h3>
            <div className="table-scroll poker-dash-table">
              <table>
                <thead>
                  <tr>
                    <th>Stakes</th>
                    <th className="num">Hours</th>
                    <th className="num">$/h</th>
                    <th className="num">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {games.map((g) => (
                    <tr key={g.key}>
                      <td>{g.label}</td>
                      <td className="num">{formatHours(g.hours)}</td>
                      <td className={`num ${plClass(g.hourly ?? 0)}`}>
                        {formatHourlyShort(g.hourly)}
                      </td>
                      <td className={`num ${plClass(g.netProfit)}`}>{formatPlShort(g.netProfit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
        <PokerStatsTournaments sessions={scope.sessions} />
      </div>

      <details className="card poker-breakdown">
        <summary>Full breakdown: cash vs tournament</summary>
        <div className="table-scroll poker-dash-table">
          <table>
            <thead>
              <tr>
                <th aria-label="Measure" />
                {SLICES.map((s) => (
                  <th key={s.id} className="num">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {BREAKDOWN_ROWS.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  {SLICES.map((s) => {
                    const v = { ...financial[s.id], ...metrics[s.id] };
                    return (
                      <td key={s.id} className={`num ${row.tone?.(v) ?? ""}`}>
                        {row.text(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <section className="card">
        <div className="poker-dash-head">
          <h3>Recent sessions</h3>
          <button type="button" className="btn ghost sm" onClick={onViewSessions}>
            View all
          </button>
        </div>
        <PokerSessionCards sessions={stats.sessions.slice(0, 5)} {...handlers} />
      </section>
    </div>
  );
}
