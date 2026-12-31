"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fetchJson } from "@/lib/fetch-json";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import type { PokerStatsBundle } from "@/lib/poker/stats";
import type { PokerSession } from "@/lib/poker/types";
import {
  parsePokerStatsFilters,
  pokerStatsFiltersQuery,
  scopePokerSessions,
  type PokerStatsFilters,
  type PokerStatsView,
} from "@/lib/poker/dashboard";
import { DEFAULT_POKER_DATE_RANGE, POKER_DATE_RANGE_PRESETS } from "@/lib/poker/date-range";
import type { PokerOnlineMode, PokerSessionTypeFilter } from "@/lib/poker/filter-sessions";
import { ErrorState } from "@/components/ui/States";
import { PokerImportMenu } from "@/components/poker/PokerImportMenu";
import { PokerSegment } from "@/components/poker/stats/PokerSegment";
import { PokerStatsDashboard } from "@/components/poker/stats/PokerStatsDashboard";
import {
  PokerStatsSessions,
  type PokerImportResult,
} from "@/components/poker/stats/PokerStatsSessions";

const VIEWS: { id: PokerStatsView; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "sessions", label: "Sessions" },
];
const TYPES: { id: PokerSessionTypeFilter; label: string }[] = [
  { id: "all", label: "All games" },
  { id: "cash_game", label: "Cash" },
  { id: "tournament", label: "Tournament" },
];
const MODES: { id: PokerOnlineMode; label: string }[] = [
  { id: "all", label: "Everywhere" },
  { id: "offline", label: "Live" },
  { id: "online", label: "Online" },
];

export function PokerStatsPage({ enabled }: { enabled: boolean }) {
  const searchParams = useSearchParams();
  const filters = useMemo(() => parsePokerStatsFilters(searchParams), [searchParams]);

  const [sessions, setSessions] = useState<PokerSession[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!enabled) return;
    setError("");
    try {
      const { res, data } = await fetchJson<{
        stats?: PokerStatsBundle;
        error?: string;
      }>("/api/poker/stats", { credentials: "include" });
      if (!res.ok) throw new Error(data.error ?? "Failed to load statistics");
      if (!data.stats) throw new Error("No statistics returned");
      setSessions(data.stats.sessions);
      console.info("[PokerStatsPage] loaded", { sessions: data.stats.sessions.length });
    } catch (e) {
      console.error("[PokerStatsPage] load failed", e);
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const scope = useMemo(
    () => (sessions ? scopePokerSessions(sessions, filters) : null),
    [sessions, filters]
  );

  // Filtering is all client-side, so change the URL without a server round trip.
  const update = (patch: Partial<PokerStatsFilters>) => {
    const query = pokerStatsFiltersQuery({ ...filters, ...patch });
    window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
  };
  const setLocation = (location: string) => update({ location });
  const resetFilters = () =>
    update({ range: DEFAULT_POKER_DATE_RANGE, sessionType: "all", mode: "all", location: "" });
  const filtered =
    filters.range.preset !== DEFAULT_POKER_DATE_RANGE.preset ||
    filters.sessionType !== "all" ||
    filters.mode !== "all" ||
    Boolean(filters.location);

  const handlers = {
    onSessionUpdated: (updated: PokerSession) => {
      setSessions((prev) => prev?.map((s) => (s.id === updated.id ? updated : s)) ?? prev);
      void load();
      console.info("[PokerStatsPage] session updated", { id: updated.id });
    },
    onSessionDeleted: (id: string) => {
      setSessions((prev) => prev?.filter((s) => s.id !== id) ?? prev);
      void load();
      console.info("[PokerStatsPage] session deleted", { id });
    },
  };
  const onImported = ({ imported, ledgerSynced }: PokerImportResult) => {
    void load();
    if (ledgerSynced) dispatchDomainEvent("savings:changed");
    console.info("[PokerStatsPage] import applied", { imported, ledgerSynced });
  };

  if (!enabled) {
    return (
      <section className="panel on">
        <p className="note">Sign in to view poker statistics.</p>
      </section>
    );
  }

  return (
    <section className="panel on poker-stats">
      <div className="poker-stats-bar">
        <PokerSegment
          label="View"
          value={filters.view}
          options={VIEWS}
          onChange={(view) => update({ view })}
        />
        <Link href="/poker" className="btn poker-stats-log">
          Log session
        </Link>
      </div>

      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {!scope || !sessions ? (
        error ? null : (
          <p className="loading">Loading statistics…</p>
        )
      ) : sessions.length === 0 ? (
        <div className="empty">
          <strong>No sessions logged yet</strong>
          <span>Log a session, or import past ones, to see your statistics.</span>
          <PokerImportMenu onImported={onImported} />
        </div>
      ) : (
        <>
          <div className="poker-stats-bar">
            <PokerSegment
              label="Period"
              value={filters.range.preset}
              options={POKER_DATE_RANGE_PRESETS}
              onChange={(preset) => update({ range: { ...filters.range, preset } })}
            />
            <PokerSegment
              label="Game type"
              value={filters.sessionType}
              options={TYPES}
              onChange={(sessionType) => update({ sessionType })}
            />
            <PokerSegment
              label="Online or live"
              value={filters.mode}
              options={MODES}
              onChange={(mode) => update({ mode })}
            />
            {filters.location && filters.view === "dashboard" ? (
              <button
                type="button"
                className="btn ghost"
                aria-label={`Remove location filter: ${filters.location}`}
                onClick={() => setLocation("")}
              >
                {filters.location} ×
              </button>
            ) : null}
            {filtered ? (
              <button type="button" className="poker-link" onClick={resetFilters}>
                Reset filters
              </button>
            ) : null}
          </div>
          {filters.range.preset === "custom" ? (
            <div className="poker-stats-bar">
              <label className="poker-field">
                <span>From</span>
                <input
                  type="date"
                  value={filters.range.customStart}
                  max={filters.range.customEnd || undefined}
                  onChange={(e) =>
                    update({ range: { ...filters.range, customStart: e.target.value } })
                  }
                />
              </label>
              <label className="poker-field">
                <span>To</span>
                <input
                  type="date"
                  value={filters.range.customEnd}
                  min={filters.range.customStart || undefined}
                  onChange={(e) =>
                    update({ range: { ...filters.range, customEnd: e.target.value } })
                  }
                />
              </label>
            </div>
          ) : null}

          {filters.view === "sessions" ? (
            <PokerStatsSessions
              scope={scope}
              sessionType={filters.sessionType}
              location={filters.location}
              onLocation={setLocation}
              onImported={onImported}
              handlers={handlers}
            />
          ) : scope.sessions.length === 0 ? (
            <div className="empty">
              <strong>No sessions match these filters</strong>
              <span>Try a longer period or another game type.</span>
              <button type="button" className="btn ghost sm" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <PokerStatsDashboard
              scope={scope}
              filters={filters}
              onLocation={setLocation}
              onViewSessions={() => {
                update({ view: "sessions" });
                window.scrollTo({ top: 0 });
              }}
              handlers={handlers}
            />
          )}
          <p className="poker-stats-foot">
            Totals in SGD. Foreign sessions use each session&apos;s stored exchange rate.
          </p>
        </>
      )}
    </section>
  );
}
