"use client";

import Link from "next/link";
import { fmt2 } from "@/lib/finance/helpers";
import { countryFlag } from "@/lib/travel/country-flag";
import {
  countdownLabel,
  dateRangeLabel,
  daysBetween,
  tripLengthDays,
  tripPhase,
} from "@/lib/travel/dashboard";
import { formatFlightTime, nextFlight } from "@/lib/travel/itinerary";
import type { TravelTrip, TravelTripSummary } from "@/lib/travel/types";

type Props = {
  trip: TravelTrip | null;
  /** Budget/spend for the trip when it is in the loaded year. */
  summary: TravelTripSummary | null;
  today: string;
  onPlan: () => void;
};

export function TravelNextTripCard({ trip, summary, today, onPlan }: Props) {
  if (!trip) {
    return (
      <div className="card travel-next travel-next--empty">
        <div className="travel-next-kicker">Next trip</div>
        <div className="travel-next-flag" aria-hidden>
          🧳
        </div>
        <p className="travel-next-title">Nothing planned yet</p>
        <p className="note">Where to next? Add a trip to start a countdown and budget.</p>
        <button type="button" className="btn sm" onClick={onPlan}>
          Plan a trip
        </button>
      </div>
    );
  }

  const phase = tripPhase(trip, today);
  const days = tripLengthDays(trip);
  const daysLeft = phase === "upcoming" ? daysBetween(today, trip.startDate) : 0;
  // Compare with a local wall-clock "now" at the start of today; good enough for a summary.
  const flight = nextFlight(trip.flights, `${today}T00:00`);
  const budgetLeft = summary ? summary.budgeted - summary.spent : null;

  return (
    <div className={`card travel-next ${phase === "ongoing" ? "travel-next--live" : ""}`}>
      <div className="travel-next-top">
        <div>
          <div className="travel-next-kicker">{phase === "ongoing" ? "Happening now" : "Next trip"}</div>
          <p className="travel-next-title">
            <span className="travel-next-flag-inline" aria-hidden>
              {countryFlag(trip.country)}
            </span>
            {trip.name}
          </p>
          <div className="note">
            {trip.country} · {dateRangeLabel(trip)} · {days} {days === 1 ? "day" : "days"}
          </div>
        </div>
        <div className="travel-next-count">
          {phase === "upcoming" && daysLeft > 1 ? (
            <>
              <span className="travel-next-num">{daysLeft}</span>
              <span className="travel-next-unit">days to go</span>
            </>
          ) : (
            <span className="travel-next-unit travel-next-unit--solo">{countdownLabel(trip, today)}</span>
          )}
        </div>
      </div>

      <dl className="travel-next-facts">
        {flight ? (
          <div>
            <dt>Flight</dt>
            <dd>
              {[flight.flightNo, [flight.from, flight.to].filter(Boolean).join(" → ")].filter(Boolean).join(" · ")}
              {flight.departAt ? <small>{formatFlightTime(flight.departAt)}</small> : null}
            </dd>
          </div>
        ) : null}
        {trip.accommodation ? (
          <div>
            <dt>Staying</dt>
            <dd className="travel-next-ellipsis">{trip.accommodation}</dd>
          </div>
        ) : null}
        {summary ? (
          <div>
            <dt>Budget</dt>
            <dd>
              {fmt2(summary.budgeted)}
              <small className={budgetLeft != null && budgetLeft < 0 ? "neg" : ""}>
                {fmt2(summary.spent)} spent · {fmt2(budgetLeft ?? 0)} left
              </small>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="travel-next-actions">
        <Link href={`/travel/${trip.id}`} className="btn sm">
          Open trip
        </Link>
        {trip.flights.length === 0 ? (
          <Link href={`/travel/${trip.id}`} className="btn ghost sm">
            Add flights
          </Link>
        ) : null}
      </div>
    </div>
  );
}
