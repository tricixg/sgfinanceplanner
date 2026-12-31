"use client";

import { useMemo, useState, type PointerEvent } from "react";
import { buildBankrollTrendSeries, type BankrollTrendPoint } from "@/lib/poker/bankroll-trend";
import { axisTicks } from "@/lib/poker/dashboard";
import type { PokerSessionTypeFilter } from "@/lib/poker/filter-sessions";
import type { PokerSession } from "@/lib/poker/types";
import { formatAxisMoney, formatChartDate, formatPlShort } from "@/components/poker/stats/format";

type SeriesKey = "total" | "cash" | "tourney";

const SERIES: { key: SeriesKey; label: string }[] = [
  { key: "total", label: "Total" },
  { key: "cash", label: "Cash" },
  { key: "tourney", label: "Tournament" },
];

const W = 1000;
const H = 270;

type Props = { sessions: PokerSession[]; sessionType: PokerSessionTypeFilter };

/** Running profit over the filtered sessions, starting from zero. */
export function PokerBankrollChart({ sessions, sessionType }: Props) {
  const [hidden, setHidden] = useState<Partial<Record<SeriesKey, boolean>>>({});
  const [hoverId, setHoverId] = useState<string | null>(null);

  const points = useMemo(() => buildBankrollTrendSeries(sessions), [sessions]);
  // With one game type selected, its line and the total are the same line.
  const series = sessionType === "all" ? SERIES : SERIES.slice(0, 1);
  const shown = sessionType === "all" ? series.filter((s) => !hidden[s.key]) : series;

  if (points.length === 0) return null;

  const ticks = axisTicks(points.flatMap((p) => shown.map((s) => p[s.key])));
  const low = ticks[0]!;
  const high = ticks[ticks.length - 1]!;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const span = last.x - first.x;
  const x = (p: BankrollTrendPoint) => (span === 0 ? W : ((p.x - first.x) / span) * W);
  const y = (value: number) => ((high - value) / (high - low)) * H;
  const line = (key: SeriesKey) =>
    `M0 ${y(0).toFixed(1)}` +
    points.map((p) => `L${x(p).toFixed(1)} ${y(p[key]).toFixed(1)}`).join("");

  const hovered = points.find((p) => p.sessionId === hoverId) ?? null;
  const read = hovered ?? last;

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    let nearest = first;
    for (const p of points) {
      if (Math.abs(x(p) - at) < Math.abs(x(nearest) - at)) nearest = p;
    }
    setHoverId(nearest.sessionId);
  };

  return (
    <section className="card poker-dash-wide">
      <div className="poker-dash-head">
        <h3>Bankroll over time</h3>
        {series.length > 1 ? (
          <div className="poker-chart-keys" role="group" aria-label="Lines to show">
            {series.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`poker-chart-key poker-line--${s.key}`}
                aria-pressed={!hidden[s.key]}
                onClick={() => setHidden((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
              >
                {s.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <p className="poker-dash-read">
        {formatChartDate(read.playedAt)}:{" "}
        {shown.length > 0
          ? shown.map((s) => `${s.label} ${formatPlShort(read[s.key])}`).join(" · ")
          : "choose a line to show"}
      </p>
      <div className="poker-chart-plot">
        {ticks.map((t) => (
          <div
            key={t}
            className={`poker-chart-tick${t === 0 ? " is-zero" : ""}`}
            style={{ top: `${(y(t) / H) * 100}%` }}
          >
            <span>{formatAxisMoney(t)}</span>
          </div>
        ))}
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Running profit from ${formatChartDate(first.playedAt)} to ${formatChartDate(last.playedAt)}, ending at ${formatPlShort(last.total)}`}
        >
          {shown.some((s) => s.key === "total") ? (
            <path className="poker-chart-area" d={`${line("total")}L${W} ${y(0)}Z`} />
          ) : null}
          {shown.map((s) => (
            <path key={s.key} className={`poker-chart-line poker-line--${s.key}`} d={line(s.key)} />
          ))}
        </svg>
        {hovered ? (
          <div className="poker-chart-cursor" style={{ left: `${(x(hovered) / W) * 100}%` }} />
        ) : null}
        <div
          className="poker-chart-hit"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHoverId(null)}
        />
      </div>
      <div className="poker-chart-dates">
        <span>{formatChartDate(first.playedAt)}</span>
        {span > 0 ? <span>{formatChartDate(last.playedAt)}</span> : null}
      </div>
    </section>
  );
}
