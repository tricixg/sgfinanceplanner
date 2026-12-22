/** Pure date maths for the Travel dashboard: year calendar, trip stats, countdown. */
import { countryFlag } from "@/lib/travel/country-flag";
import type { TravelTrip, TravelTripSummary } from "@/lib/travel/types";

const DAY_MS = 86_400_000;

function toUtcMs(ymd: string): number {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** Inclusive day count of a trip (a 1-day trip starts and ends the same day). */
export function tripLengthDays(trip: Pick<TravelTrip, "startDate" | "endDate">): number {
  return daysBetween(trip.startDate, trip.endDate) + 1;
}

/** Days of the trip that fall inside `year`. */
export function tripDaysInYear(trip: Pick<TravelTrip, "startDate" | "endDate">, year: number): number {
  const start = trip.startDate > `${year}-01-01` ? trip.startDate : `${year}-01-01`;
  const end = trip.endDate < `${year}-12-31` ? trip.endDate : `${year}-12-31`;
  return end < start ? 0 : daysBetween(start, end) + 1;
}

/** Map of YYYY-MM-DD → ids of trips on that day, limited to `year`. */
export function buildYearDayMap(
  trips: Array<Pick<TravelTrip, "id" | "startDate" | "endDate">>,
  year: number
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const yStart = toUtcMs(`${year}-01-01`);
  const yEnd = toUtcMs(`${year}-12-31`);
  for (const trip of trips) {
    const from = Math.max(toUtcMs(trip.startDate), yStart);
    const to = Math.min(toUtcMs(trip.endDate), yEnd);
    for (let ms = from; ms <= to; ms += DAY_MS) {
      const key = fromUtcMs(ms);
      const list = map.get(key);
      if (list) list.push(trip.id);
      else map.set(key, [trip.id]);
    }
  }
  return map;
}

export type TripPhase = "upcoming" | "ongoing" | "past";

export function tripPhase(trip: Pick<TravelTrip, "startDate" | "endDate">, today: string): TripPhase {
  if (today < trip.startDate) return "upcoming";
  if (today > trip.endDate) return "past";
  return "ongoing";
}

export type CountryStat = {
  country: string;
  flag: string;
  trips: number;
  days: number;
  spent: number;
};

/** One row per destination (case-insensitive), most days first. */
export function countryStats(trips: TravelTripSummary[], year: number): CountryStat[] {
  const byKey = new Map<string, CountryStat>();
  for (const trip of trips) {
    const key = trip.country.trim().toLowerCase() || "—";
    const row = byKey.get(key) ?? {
      country: trip.country.trim() || "—",
      flag: countryFlag(trip.country),
      trips: 0,
      days: 0,
      spent: 0,
    };
    row.trips += 1;
    row.days += tripDaysInYear(trip, year);
    row.spent += trip.spent;
    byKey.set(key, row);
  }
  return [...byKey.values()].sort((a, b) => b.days - a.days || b.spent - a.spent);
}

export type TravelYearStats = {
  spent: number;
  budgeted: number;
  trips: number;
  countries: number;
  daysAway: number;
  /** Spent ÷ days away; 0 when no days. */
  perDay: number;
};

export function travelYearStats(trips: TravelTripSummary[], year: number): TravelYearStats {
  const spent = trips.reduce((s, t) => s + t.spent, 0);
  const budgeted = trips.reduce((s, t) => s + t.budgeted, 0);
  const daysAway = buildYearDayMap(trips, year).size;
  return {
    spent,
    budgeted,
    trips: trips.length,
    countries: countryStats(trips, year).length,
    daysAway,
    perDay: daysAway > 0 ? spent / daysAway : 0,
  };
}

/** "in 12 days", "tomorrow", "today", "day 3 of 7". */
export function countdownLabel(trip: Pick<TravelTrip, "startDate" | "endDate">, today: string): string {
  const phase = tripPhase(trip, today);
  if (phase === "ongoing") {
    return `Day ${daysBetween(trip.startDate, today) + 1} of ${tripLengthDays(trip)}`;
  }
  if (phase === "past") return "Done";
  const d = daysBetween(today, trip.startDate);
  return d === 1 ? "Tomorrow" : `${d} days to go`;
}

/** Monday-first weekday index (0 = Mon … 6 = Sun) of a date. */
export function weekdayMon0(ymd: string): number {
  return (new Date(toUtcMs(ymd)).getUTCDay() + 6) % 7;
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** "12 Mar" or "12 Mar 2027" when not in `year`. */
export function shortDate(ymd: string, year?: number): string {
  const d = new Date(toUtcMs(ymd));
  const s = d.toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });
  return year != null && d.getUTCFullYear() !== year ? `${s} ${d.getUTCFullYear()}` : s;
}

export function dateRangeLabel(trip: Pick<TravelTrip, "startDate" | "endDate">, year?: number): string {
  if (trip.startDate === trip.endDate) return shortDate(trip.startDate, year);
  return `${shortDate(trip.startDate, year)} – ${shortDate(trip.endDate, year)}`;
}
