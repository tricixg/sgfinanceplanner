"use client";

import { EmptyState } from "@/components/ui/States";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import { countryFlag } from "@/lib/travel/country-flag";
import { countryStats, dateRangeLabel, daysInMonth, tripPhase, travelYearStats } from "@/lib/travel/dashboard";
import { sgtParts } from "@/lib/time/sgt";
import type { TravelTrip, TravelTripSummary } from "@/lib/travel/types";
import { TravelNextTripCard } from "@/components/travel/TravelNextTripCard";
import { TravelYearCalendar } from "@/components/travel/TravelYearCalendar";
import { errorMessage } from "@/lib/ui/notify";
import { ErrorState } from "@/components/ui/States";

type Props = { enabled: boolean };

function currentYear(): number {
  return Number(sgtParts().year);
}

function sgtToday(): string {
  const p = sgtParts();
  return `${p.year}-${p.month}-${p.day}`;
}

const PHASE_LABEL = { upcoming: "Upcoming", ongoing: "Now", past: "Done" } as const;
const PHASE_PILL = { upcoming: "travel-upcoming", ongoing: "good", past: "neutral" } as const;

export function TabTravel({ enabled }: Props) {
  const router = useRouter();
  const [year, setYear] = useState(currentYear());
  const [items, setItems] = useState<TravelTripSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [totals, setTotals] = useState({ budgeted: 0, spent: 0 });
  const [nextTrip, setNextTrip] = useState<TravelTrip | null>(null);
  const [today, setToday] = useState(sgtToday);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [msg, setMsg] = useState("");
  const [openingTrip, setOpeningTrip] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    setLoading(true);
    setLoadError("");
    void (async () => {
      try {
        const { res, data } = await fetchJson<{
          items?: TravelTripSummary[];
          totals?: { budgeted: number; spent: number };
          nextTrip?: TravelTrip | null;
          today?: string;
          error?: string;
        }>(`/api/travel/trips?year=${year}`, { credentials: "include" });
        if (!res.ok) {
          setLoadError(data.error ?? "Failed to load trips");
          setItems([]);
          setTotals({ budgeted: 0, spent: 0 });
        } else {
          setItems(data.items ?? []);
          setTotals(data.totals ?? { budgeted: 0, spent: 0 });
          setNextTrip(data.nextTrip ?? null);
          if (data.today) setToday(data.today);
        }
      } catch (e) {
        console.error("[TabTravel] trips load failed", e);
        setLoadError(errorMessage(e, "Failed to load trips"));
        setItems([]);
        setTotals({ budgeted: 0, spent: 0 });
      } finally {
        setLoading(false);
      }
    })();
  }, [enabled, year, reloadKey]);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !country.trim() || !startDate || !endDate) {
      setMsg("Enter country, trip name, and date range");
      return;
    }
    setSaving(true);
    setOpeningTrip(false);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ item?: { id: string }; error?: string }>(
        "/api/travel/trips",
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            country,
            startDate,
            endDate,
          }),
        }
      );
      if (!res.ok || !data.item?.id) {
        setMsg(data.error ?? "Failed to create trip");
        return;
      }
      setOpeningTrip(true);
      router.push(`/travel/${data.item.id}`);
    } catch (e) {
      console.error("[TabTravel] create trip failed", e);
      setMsg(errorMessage(e, "Failed to create trip"));
    } finally {
      setSaving(false);
    }
  };

  const net = useMemo(() => totals.budgeted - totals.spent, [totals]);
  const stats = useMemo(() => travelYearStats(items, year), [items, year]);
  const places = useMemo(() => countryStats(items, year), [items, year]);
  const nextSummary = useMemo(
    () => (nextTrip ? (items.find((t) => t.id === nextTrip.id) ?? null) : null),
    [items, nextTrip]
  );
  const maxPlaceSpent = Math.max(1, ...places.map((p) => p.spent));
  const budgetPct = totals.budgeted > 0 ? Math.min(100, (totals.spent / totals.budgeted) * 100) : 0;

  if (!enabled) {
    return (
      <section className="panel on">
        <p className="note">Sign in to manage travel trips and budgets.</p>
      </section>
    );
  }

  if (openingTrip) {
    return (
      <section className="panel on">
        <div className="card" style={{ textAlign: "center", padding: "28px 20px" }}>
          <p className="loading" style={{ padding: 0, margin: 0 }}>
            Opening trip...
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel on">
      <div className="section-head">
        <h2>Travel</h2>
        <div className="toolbar travel-year-nav" style={{ marginTop: 0 }}>
          <button type="button" className="btn ghost sm" aria-label="Previous year" onClick={() => setYear((y) => y - 1)}>
            ‹
          </button>
          <span className="travel-year-label">{year}</span>
          <button type="button" className="btn ghost sm" aria-label="Next year" onClick={() => setYear((y) => y + 1)}>
            ›
          </button>
          {year !== currentYear() ? (
            <button type="button" className="btn ghost sm" onClick={() => setYear(currentYear())}>
              This year
            </button>
          ) : null}
          <button type="button" className="btn sm" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? "Close" : "+ New trip"}
          </button>
        </div>
      </div>

      {showCreate ? (
      <form className="card travel-create-form" onSubmit={(e) => void onCreate(e)} style={{ marginBottom: 12 }}>
        <div className="travel-create-grid">
          <label className="travel-field">
            <span>Trip name</span>
            <input
              type="text"
              placeholder="Trip name (e.g. Japan 2026)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="travel-field">
            <span>Country {country.trim() ? countryFlag(country) : ""}</span>
            <input
              type="text"
              placeholder="Country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            />
          </label>
          <label className="travel-field">
            <span>Start date</span>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label className="travel-field">
            <span>End date</span>
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
          <button type="submit" className="btn sm" disabled={saving || openingTrip}>
            {saving ? "Creating…" : "Create trip"}
          </button>
        </div>
      </form>
      ) : null}

      {loading ? (
        <p className="note">Loading trips…</p>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <>
        <div className="grid g4 travel-kpis">
          <div className="stat accent">
            <div className="lbl">Spent in {year}</div>
            <div className="val">{fmt2(totals.spent)}</div>
            <div className="note">
              {totals.budgeted > 0 ? `${Math.round((totals.spent / totals.budgeted) * 100)}% of ${fmt2(totals.budgeted)} budget` : "No budget set"}
            </div>
            {totals.budgeted > 0 ? (
              <div className="travel-kpi-bar" aria-hidden>
                <i style={{ width: `${budgetPct}%` }} className={net < 0 ? "over" : ""} />
              </div>
            ) : null}
          </div>
          <div className="stat">
            <div className="lbl">Trips</div>
            <div className="val">{stats.trips}</div>
            <div className="note">
              {stats.countries} {stats.countries === 1 ? "place" : "places"}
            </div>
          </div>
          <div className="stat">
            <div className="lbl">Days away</div>
            <div className="val">{stats.daysAway}</div>
            <div className="note">{Math.round((stats.daysAway / (daysInMonth(year, 2) === 29 ? 366 : 365)) * 100)}% of the year</div>
          </div>
          <div className="stat">
            <div className="lbl">Avg per day away</div>
            <div className="val">{fmt2(stats.perDay)}</div>
            <div className="note">{stats.trips > 0 ? `${fmt2(totals.spent / stats.trips)} per trip` : "—"}</div>
          </div>
        </div>

        <div className="travel-dash-row">
          <TravelNextTripCard trip={nextTrip} summary={nextSummary} today={today} onPlan={() => setShowCreate(true)} />
          <div className="card travel-places">
            <div className="section-head">
              <h3>Places in {year}</h3>
              <span className="note">By spend</span>
            </div>
            {places.length === 0 ? (
              <EmptyState
                emoji="🗺️"
                title="No places yet"
              >
                Places you visit this year will show up here.
              </EmptyState>
            ) : (
              <div className="rank">
                {[...places]
                  .sort((a, b) => b.spent - a.spent)
                  .map((p) => (
                    <div key={p.country} className="rank-row">
                      <div className="rank-name">
                        <span aria-hidden>{p.flag}</span>
                        <span>
                          {p.country} <small className="note">· {p.days}d{p.trips > 1 ? ` · ${p.trips} trips` : ""}</small>
                        </span>
                      </div>
                      <div className="rank-val">{fmt2(p.spent)}</div>
                      <div className="rank-bar">
                        <i style={{ width: `${(p.spent / maxPlaceSpent) * 100}%`, background: "var(--sky)" }} />
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>

        <TravelYearCalendar year={year} trips={items} today={today} />

        <div className="card table-scroll">
          <div className="section-head">
            <h3>Trips &amp; expenses</h3>
            <span className="note">Open a trip to log expenses, budgets and flights</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Trip</th>
                <th>Country</th>
                <th>Date range</th>
                <th className="num">Budgeted</th>
                <th className="num">Spent</th>
                <th className="num">Balance</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="note">
                    No trips for {year} yet.
                  </td>
                </tr>
              ) : (
                items.map((trip) => (
                  <tr key={trip.id}>
                    <td>
                      <Link href={`/travel/${trip.id}`} className="travel-trip-link">
                        {trip.name}
                      </Link>{" "}
                      <span className={`status-pill ${PHASE_PILL[tripPhase(trip, today)]}`}>
                        {PHASE_LABEL[tripPhase(trip, today)]}
                      </span>
                    </td>
                    <td>
                      <span aria-hidden>{countryFlag(trip.country)}</span> {trip.country}
                    </td>
                    <td>{dateRangeLabel(trip, year)}</td>
                    <td className="num">{fmt2(trip.budgeted)}</td>
                    <td className="num">{fmt2(trip.spent)}</td>
                    <td className={`num ${trip.budgeted - trip.spent < 0 ? "neg" : ""}`}>
                      {fmt2(trip.budgeted - trip.spent)}
                    </td>
                    <td>
                      <Link href={`/travel/${trip.id}`} className="btn ghost sm">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="num">{fmt2(totals.budgeted)}</td>
                <td className="num">{fmt2(totals.spent)}</td>
                <td className={`num ${net < 0 ? "neg" : ""}`}>{fmt2(net)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        </>
      )}

      {msg ? <p className="note">{msg}</p> : null}
    </section>
  );
}
