"use client";

import { useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { formatFlightTime } from "@/lib/travel/itinerary";
import type { TravelFlight, TravelTrip } from "@/lib/travel/types";
import { errorMessage, notifyError, notifySaveFailed } from "@/lib/ui/notify";

type Props = {
  trip: TravelTrip;
  onSaved: (trip: TravelTrip) => void;
};

function blankFlight(): TravelFlight {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()),
    airline: "",
    flightNo: "",
    from: "",
    to: "",
    departAt: "",
    arriveAt: "",
    confirmation: "",
  };
}

/** Flights + where you're staying, shown on the trip page and editable in place. */
export function TravelItineraryCard({ trip, onSaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [flights, setFlights] = useState<TravelFlight[]>(trip.flights);
  const [accommodation, setAccommodation] = useState(trip.accommodation);
  const [msg, setMsg] = useState("");

  const startEdit = () => {
    setFlights(trip.flights.length > 0 ? trip.flights : [blankFlight()]);
    setAccommodation(trip.accommodation);
    setMsg("");
    setEditing(true);
  };

  const patch = (id: string, field: keyof TravelFlight, value: string) =>
    setFlights((prev) => prev.map((f) => (f.id === id ? { ...f, [field]: value } : f)));

  const save = async () => {
    setSaving(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ item?: TravelTrip; error?: string }>(
        `/api/travel/trips/${trip.id}`,
        {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ flights, accommodation }),
        }
      );
      if (!res.ok || !data.item) {
        setMsg(data.error ?? "Failed to save itinerary");
        notifyError(data.error ?? "Couldn't save itinerary. Please try again.");
        return;
      }
      onSaved(data.item);
      setEditing(false);
    } catch (e) {
      console.error("[TravelItineraryCard] save failed", e);
      setMsg(errorMessage(e, "Failed to save itinerary"));
      notifySaveFailed("itinerary", e);
    } finally {
      setSaving(false);
    }
  };

  const empty = trip.flights.length === 0 && !trip.accommodation;

  return (
    <div className="card travel-itinerary">
      <div className="section-head">
        <h3>Itinerary</h3>
        <div className="toolbar" style={{ marginTop: 0 }}>
          {editing ? (
            <>
              <button type="button" className="btn ghost sm" disabled={saving} onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="button" className="btn sm" disabled={saving} onClick={() => void save()}>
                {saving ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost sm" onClick={startEdit}>
              {empty ? "Add flights" : "Edit"}
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <div className="travel-itin-edit">
          {flights.map((f, i) => (
            <fieldset key={f.id} className="travel-itin-edit-row">
              <legend>Flight {i + 1}</legend>
              <label className="travel-field">
                <span>Airline</span>
                <input value={f.airline} placeholder="Singapore Airlines" onChange={(e) => patch(f.id, "airline", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>Flight no.</span>
                <input value={f.flightNo} placeholder="SQ638" onChange={(e) => patch(f.id, "flightNo", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>From</span>
                <input value={f.from} placeholder="SIN" onChange={(e) => patch(f.id, "from", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>To</span>
                <input value={f.to} placeholder="NRT" onChange={(e) => patch(f.id, "to", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>Departs (local)</span>
                <input type="datetime-local" value={f.departAt} onChange={(e) => patch(f.id, "departAt", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>Arrives (local)</span>
                <input type="datetime-local" value={f.arriveAt} onChange={(e) => patch(f.id, "arriveAt", e.target.value)} />
              </label>
              <label className="travel-field">
                <span>Booking ref</span>
                <input value={f.confirmation} placeholder="ABC123" onChange={(e) => patch(f.id, "confirmation", e.target.value)} />
              </label>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setFlights((prev) => prev.filter((x) => x.id !== f.id))}
              >
                Remove
              </button>
            </fieldset>
          ))}
          <button type="button" className="btn ghost sm" onClick={() => setFlights((prev) => [...prev, blankFlight()])}>
            + Add flight
          </button>
          <label className="travel-field" style={{ marginTop: 12 }}>
            <span>Staying at</span>
            <input
              value={accommodation}
              placeholder="Hotel name, address or Airbnb link"
              onChange={(e) => setAccommodation(e.target.value)}
            />
          </label>
        </div>
      ) : empty ? (
        <p className="note">Add your flights and where you&apos;re staying to keep everything for this trip in one place.</p>
      ) : (
        <>
          {trip.flights.length > 0 ? (
            <ol className="travel-flights">
              {trip.flights.map((f) => (
                <li key={f.id} className="travel-flight">
                  <div className="travel-flight-route">
                    <strong>{f.from || "—"}</strong>
                    <span className="travel-flight-line" aria-hidden>✈</span>
                    <strong>{f.to || "—"}</strong>
                  </div>
                  <div className="travel-flight-meta">
                    <span>{[f.airline, f.flightNo].filter(Boolean).join(" · ") || "Flight"}</span>
                    {f.departAt ? <span>Departs {formatFlightTime(f.departAt)}</span> : null}
                    {f.arriveAt ? <span>Arrives {formatFlightTime(f.arriveAt)}</span> : null}
                    {f.confirmation ? <span className="travel-flight-ref">Ref {f.confirmation}</span> : null}
                  </div>
                </li>
              ))}
            </ol>
          ) : null}
          {trip.accommodation ? (
            <p className="travel-stay">
              <span aria-hidden>🏨</span> {trip.accommodation}
            </p>
          ) : null}
        </>
      )}
      {msg ? <p className="note neg">{msg}</p> : null}
    </div>
  );
}
