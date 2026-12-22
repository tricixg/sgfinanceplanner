import { describe, expect, it } from "vitest";
import {
  buildYearDayMap,
  countdownLabel,
  countryStats,
  daysBetween,
  tripDaysInYear,
  tripPhase,
  travelYearStats,
  weekdayMon0,
} from "@/lib/travel/dashboard";
import type { TravelTripSummary } from "@/lib/travel/types";

const trip = (id: string, country: string, startDate: string, endDate: string, spent = 0): TravelTripSummary => ({
  id,
  userId: "u",
  name: id,
  country,
  startDate,
  endDate,
  status: "planned",
  sortOrder: 0,
  flights: [],
  accommodation: "",
  budgeted: 0,
  spent,
});

describe("travel dashboard maths", () => {
  it("counts days across month and year boundaries", () => {
    expect(daysBetween("2026-02-27", "2026-03-02")).toBe(3);
    expect(tripDaysInYear(trip("a", "JP", "2025-12-30", "2026-01-02"), 2026)).toBe(2);
    expect(tripDaysInYear(trip("a", "JP", "2025-12-30", "2026-01-02"), 2025)).toBe(2);
    expect(tripDaysInYear(trip("a", "JP", "2027-01-01", "2027-01-05"), 2026)).toBe(0);
  });

  it("maps days to trips within the year, sharing overlap days", () => {
    const map = buildYearDayMap(
      [trip("jp", "Japan", "2026-03-10", "2026-03-12"), trip("kr", "Korea", "2026-03-12", "2026-03-13"), trip("x", "TH", "2025-12-31", "2026-01-01")],
      2026
    );
    expect(map.get("2026-03-12")).toEqual(["jp", "kr"]);
    expect(map.has("2025-12-31")).toBe(false);
    expect(map.get("2026-01-01")).toEqual(["x"]);
    expect(map.size).toBe(5);
  });

  it("phases and countdowns", () => {
    const t = trip("a", "JP", "2026-12-25", "2026-12-28");
    expect(tripPhase(t, "2026-12-22")).toBe("upcoming");
    expect(countdownLabel(t, "2026-12-22")).toBe("3 days to go");
    expect(countdownLabel(t, "2026-12-24")).toBe("Tomorrow");
    expect(countdownLabel(t, "2026-12-26")).toBe("Day 2 of 4");
    expect(tripPhase(t, "2026-12-29")).toBe("past");
  });

  it("groups places case-insensitively and totals the year without double-counting overlap days", () => {
    const trips = [
      trip("a", "Japan", "2026-03-01", "2026-03-05", 1000),
      trip("b", "japan ", "2026-10-01", "2026-10-02", 500),
      trip("c", "Korea", "2026-03-05", "2026-03-06", 300),
    ];
    const places = countryStats(trips, 2026);
    expect(places[0]).toMatchObject({ country: "Japan", flag: "🇯🇵", trips: 2, days: 7, spent: 1500 });
    const s = travelYearStats(trips, 2026);
    expect(s).toMatchObject({ trips: 3, countries: 2, daysAway: 8, spent: 1800 });
    expect(s.perDay).toBe(225);
  });

  it("weekday is Monday-first", () => {
    expect(weekdayMon0("2026-12-21")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-27")).toBe(6); // Sunday
  });
});
