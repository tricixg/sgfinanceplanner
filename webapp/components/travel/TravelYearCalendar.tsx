"use client";

import Link from "next/link";
import { useMemo } from "react";
import { countryFlag } from "@/lib/travel/country-flag";
import { buildYearDayMap, dateRangeLabel, daysInMonth, weekdayMon0 } from "@/lib/travel/dashboard";
import type { TravelTrip } from "@/lib/travel/types";

type Props = {
  year: number;
  trips: TravelTrip[];
  today: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Whole-year calendar; each day away shows the destination's flag. */
export function TravelYearCalendar({ year, trips, today }: Props) {
  const dayMap = useMemo(() => buildYearDayMap(trips, year), [trips, year]);
  const byId = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  return (
    <div className="card travel-cal-card">
      <div className="section-head">
        <h3>{year} at a glance</h3>
        <span className="note">
          {dayMap.size} {dayMap.size === 1 ? "day" : "days"} away
        </span>
      </div>

      <div className="travel-cal">
        {MONTHS.map((label, mi) => {
          const month = mi + 1;
          const first = `${year}-${pad(month)}-01`;
          const lead = weekdayMon0(first);
          const count = daysInMonth(year, month);
          return (
            <div key={label} className="travel-cal-month">
              <div className="travel-cal-month-name">{label}</div>
              <div className="travel-cal-grid">
                {WEEKDAYS.map((w, i) => (
                  <span key={`h${i}`} className="travel-cal-wd" aria-hidden>
                    {w}
                  </span>
                ))}
                {Array.from({ length: lead }, (_, i) => (
                  <span key={`b${i}`} />
                ))}
                {Array.from({ length: count }, (_, i) => {
                  const day = i + 1;
                  const key = `${year}-${pad(month)}-${pad(day)}`;
                  const ids = dayMap.get(key);
                  const dayTrips = (ids ?? []).map((id) => byId.get(id)).filter(Boolean) as TravelTrip[];
                  const isToday = key === today;
                  if (dayTrips.length === 0) {
                    return (
                      <span key={key} className={`travel-cal-day ${isToday ? "is-today" : ""}`}>
                        {day}
                      </span>
                    );
                  }
                  const t = dayTrips[0]!;
                  const title = `${day} ${label}: ${dayTrips.map((x) => `${x.name} (${x.country})`).join(", ")}`;
                  return (
                    <Link
                      key={key}
                      href={`/travel/${t.id}`}
                      className={`travel-cal-day is-away ${key < today ? "is-past" : ""} ${isToday ? "is-today" : ""}`}
                      title={title}
                      aria-label={title}
                    >
                      {countryFlag(t.country)}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {trips.length > 0 ? (
        <ul className="travel-cal-legend">
          {trips.map((t) => (
            <li key={t.id}>
              <Link href={`/travel/${t.id}`}>
                <span aria-hidden>{countryFlag(t.country)}</span> {t.name}
                <small>{dateRangeLabel(t, year)}</small>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">No trips in {year} yet — your days away will show up here with a flag.</p>
      )}
    </div>
  );
}
