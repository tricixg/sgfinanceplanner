"use client";

import { useMemo, useState } from "react";
import {
  cashGameSessionLengthBuckets,
  pokerMonthBuckets,
  pokerSessionYears,
  pokerWeekdayBuckets,
  pokerYearBuckets,
  type ChartBucket,
} from "@/lib/poker/stats";
import type { PokerSession } from "@/lib/poker/types";
import { PokerSegment } from "@/components/poker/stats/PokerSegment";
import {
  formatHourlyShort,
  formatPlShort,
  formatSessionCount,
} from "@/components/poker/stats/format";

type Metric = "netProfit" | "hourly";
type Group = "month" | "weekday" | "year" | "length";

const METRICS: { id: Metric; label: string }[] = [
  { id: "netProfit", label: "Profit" },
  { id: "hourly", label: "$/h" },
];
const GROUPS: { id: Group; label: string }[] = [
  { id: "month", label: "Month" },
  { id: "weekday", label: "Weekday" },
  { id: "year", label: "Year" },
  { id: "length", label: "Length" },
];

const valueOf = (bucket: ChartBucket, metric: Metric) =>
  metric === "hourly" ? (bucket.hourly ?? 0) : bucket.netProfit;

function describeBucket(bucket: ChartBucket, metric: Metric): string {
  const value =
    metric === "hourly" ? formatHourlyShort(bucket.hourly) : formatPlShort(bucket.netProfit);
  return `${bucket.label}: ${value} from ${formatSessionCount(bucket.sessions)}`;
}

export function PokerProfitBars({ sessions }: { sessions: PokerSession[] }) {
  const [metric, setMetric] = useState<Metric>("netProfit");
  const [group, setGroup] = useState<Group>("month");
  const [year, setYear] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const years = useMemo(() => pokerSessionYears(sessions), [sessions]);
  const activeYear = years.includes(year) ? year : "";
  const buckets = useMemo(() => {
    if (group === "month") return pokerMonthBuckets(sessions, activeYear || undefined);
    if (group === "weekday") return pokerWeekdayBuckets(sessions);
    if (group === "year") return pokerYearBuckets(sessions);
    return cashGameSessionLengthBuckets(sessions);
  }, [sessions, group, activeYear]);

  const values = buckets.map((b) => valueOf(b, metric));
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const scale = top - bottom || 1;
  const pct = (n: number) => `${(n / scale) * 100}%`;

  const pickedBucket = buckets.find((b) => b.label === picked);
  const best = buckets[values.indexOf(Math.max(...values))];
  const read = pickedBucket ?? best;

  return (
    <section className="card">
      <div className="poker-dash-head">
        <h3>When you win</h3>
        <PokerSegment label="Measure" value={metric} options={METRICS} onChange={setMetric} />
      </div>
      <div className="poker-bars-controls">
        <PokerSegment
          label="Group by"
          className="poker-seg--fill"
          value={group}
          options={GROUPS}
          onChange={(next) => {
            setGroup(next);
            setPicked(null);
          }}
        />
        {group === "month" && years.length > 1 ? (
          <select
            className="poker-select"
            aria-label="Year"
            value={activeYear}
            onChange={(e) => setYear(e.target.value)}
          >
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {read ? (
        <>
          <p className="poker-dash-read">
            {pickedBucket ? "" : "Best: "}
            {describeBucket(read, metric)}
            {group === "length" ? ", cash games only" : ""}
          </p>
          <div className="poker-bars">
            {buckets.map((b, i) => {
              const value = values[i]!;
              return (
                <button
                  key={b.label}
                  type="button"
                  className={`poker-bar${b.label === read.label ? " is-read" : ""}`}
                  aria-label={describeBucket(b, metric)}
                  onPointerEnter={() => setPicked(b.label)}
                  onFocus={() => setPicked(b.label)}
                  onClick={() => setPicked(b.label)}
                >
                  <span className="poker-bar-plot">
                    <span className="poker-bar-zero" style={{ top: pct(top) }} />
                    <span
                      className={`poker-bar-fill${value < 0 ? " is-neg" : ""}`}
                      style={{ top: pct(top - Math.max(value, 0)), height: pct(Math.abs(value)) }}
                    />
                  </span>
                  <span className="poker-bar-label">{b.label}</span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <p className="note">
          Session length needs cash sessions with at least 1 hour logged.
        </p>
      )}
    </section>
  );
}
