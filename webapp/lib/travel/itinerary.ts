/** Flight itinerary stored as jsonb on travel_trips.flights. */
import type { TravelFlight } from "@/lib/travel/types";

const MAX_FLIGHTS = 20;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function datetime(v: unknown): string {
  const s = text(v, 16);
  return DATETIME.test(s) ? s : "";
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

/** Keep well-formed fields, drop empty rows, sort by departure. Never throws. */
export function sanitizeFlights(input: unknown): TravelFlight[] {
  if (!Array.isArray(input)) return [];
  const out: TravelFlight[] = [];
  for (const raw of input.slice(0, MAX_FLIGHTS)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const flight: TravelFlight = {
      id: text(r.id, 64) || newId(),
      airline: text(r.airline, 60),
      flightNo: text(r.flightNo, 20).toUpperCase(),
      from: text(r.from, 60).toUpperCase(),
      to: text(r.to, 60).toUpperCase(),
      departAt: datetime(r.departAt),
      arriveAt: datetime(r.arriveAt),
      confirmation: text(r.confirmation, 40).toUpperCase(),
    };
    if (!flight.airline && !flight.flightNo && !flight.from && !flight.to && !flight.departAt) continue;
    out.push(flight);
  }
  return out.sort((a, b) => (a.departAt || "9999").localeCompare(b.departAt || "9999"));
}

/** "Fri 12 Mar, 08:45" from a wall-clock YYYY-MM-DDTHH:mm. */
export function formatFlightTime(dt: string): string {
  if (!DATETIME.test(dt)) return "";
  const [date, time] = dt.split("T");
  const [y, m, d] = date!.split("-").map(Number);
  const day = new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-SG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return `${day}, ${time}`;
}

/** The first flight departing on/after `nowLocal` (YYYY-MM-DDTHH:mm), or null. */
export function nextFlight(flights: TravelFlight[], nowLocal: string): TravelFlight | null {
  return flights.find((f) => f.departAt && f.departAt >= nowLocal) ?? null;
}
