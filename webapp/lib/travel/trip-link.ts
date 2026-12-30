import type { Expense } from "@/lib/savings/types";
import { parseTravelExpenseParts } from "@/lib/travel/notes";
import type { TravelTrip } from "@/lib/travel/types";

/**
 * Sets `travelTripId` on each expense to the trip it belongs to. The saved link
 * (`expenses.travel_trip_id`) decides; an expense without one, such as a "Japan - Flights" note
 * typed in Transactions, goes to the trip its note names. `trips` must be all of the user's.
 */
export function assignExpensesToTrips(trips: TravelTrip[], expenses: Expense[]): Expense[] {
  const ids = new Set(trips.map((t) => t.id));
  return expenses.map((e) =>
    e.travelTripId && ids.has(e.travelTripId)
      ? e
      : { ...e, travelTripId: tripNamedByNote(trips, e)?.id ?? null }
  );
}

/**
 * The trip an unlinked expense's note names. Where several fit: the longest name ("Japan - Spring"
 * over "Japan"), then the first to end on or after the expense's date (during the trip, or booked
 * ahead of it), then the last to end. Migration 115 links older expenses by the same rule.
 */
function tripNamedByNote(trips: TravelTrip[], expense: Expense): TravelTrip | null {
  const named = trips.filter((t) => t.name.trim() && parseTravelExpenseParts(t.name, expense.note));
  if (named.length === 0) return null;
  const longest = Math.max(...named.map((t) => t.name.trim().length));
  const spent = expense.spentAt.slice(0, 10);
  const byEnd = named
    .filter((t) => t.name.trim().length === longest)
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
  return byEnd.find((t) => t.endDate >= spent) ?? byEnd[byEnd.length - 1];
}
