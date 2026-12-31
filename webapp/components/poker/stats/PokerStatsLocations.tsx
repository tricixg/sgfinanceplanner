"use client";

import type { LocationBreakdownRow } from "@/lib/poker/stats";
import {
  formatHourlyShort,
  formatHours,
  formatPct,
  formatPlShort,
  formatSessionCount,
  plClass,
} from "@/components/poker/stats/format";

type Props = {
  locations: LocationBreakdownRow[];
  selected: string;
  /** Called with "" when the selected location is picked again. */
  onSelect: (location: string) => void;
};

export function PokerStatsLocations({ locations, selected, onSelect }: Props) {
  const largest = Math.max(1, ...locations.map((l) => Math.abs(l.netProfit)));

  return (
    <section className="card">
      <h3>Where you win</h3>
      <p className="poker-dash-read">Select a location to filter the whole dashboard</p>
      <div className="poker-loc-list">
        {locations.map((l) => (
          <button
            key={l.location}
            type="button"
            className="poker-loc"
            aria-pressed={l.location === selected}
            onClick={() => onSelect(l.location === selected ? "" : l.location)}
          >
            <span className="poker-loc-top">
              <span>{l.location}</span>
              <span className={plClass(l.netProfit)}>{formatPlShort(l.netProfit)}</span>
            </span>
            <span className="poker-loc-track">
              <span
                className={l.netProfit < 0 ? "is-neg" : undefined}
                style={{ width: `${(Math.abs(l.netProfit) / largest) * 100}%` }}
              />
            </span>
            <span className="poker-loc-meta">
              {[
                formatSessionCount(l.sessions),
                formatHours(l.hours),
                formatHourlyShort(l.hourly),
                `${formatPct(l.wonPct)} won`,
              ].join(" · ")}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
