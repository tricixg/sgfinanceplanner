"use client";

import { EmptyState } from "@/components/ui/States";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import { pokerProfitSgd } from "@/lib/fx/convert";
import {
  formatSessionAmountWithSgd,
  formatSessionPlCell,
  formatSessionReturnCell,
} from "@/lib/poker/format-session-amount";
import type { PokerGame, PokerSession } from "@/lib/poker/types";
import { sessionGameLabel } from "@/lib/poker/types";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { usePokerSessionForm } from "@/hooks/usePokerSessionForm";
import { formatPokerPlayedAtDisplay } from "@/lib/poker/played-at";
import { PokerManageCatalogModal } from "@/components/poker/PokerManageCatalogModal";
import { PokerSessionDetailModal } from "@/components/poker/PokerSessionDetailModal";
import { PokerSessionEditModal } from "@/components/poker/PokerSessionEditModal";
import { PokerSessionForm } from "@/components/poker/PokerSessionForm";
import { PokerSessionMobileCard } from "@/components/poker/PokerSessionMobileCard";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { errorMessage } from "@/lib/ui/notify";
import { ErrorState } from "@/components/ui/States";

function monthBounds(): { from: string; to: string } {
  const d = new Date();
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const from = `${ym}-01`;
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const to = `${ym}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

function formatPl(value: number): string {
  const prefix = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${prefix}${fmt2(Math.abs(value))}`;
}

function tournamentResultLabel(session: PokerSession): string {
  if (session.sessionType !== "tournament") return "—";
  if (session.tournamentResult === "busted") return "Busted";
  if (session.tournamentResult === "placed") {
    const place =
      session.tournamentPlace != null ? `#${session.tournamentPlace}` : "Placed";
    const entries =
      session.tournamentEntries != null ? ` / ${session.tournamentEntries}` : "";
    return `${place}${entries}`;
  }
  return "—";
}

export function TabPoker({ enabled }: { enabled: boolean }) {
  const [items, setItems] = useState<PokerSession[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [games, setGames] = useState<PokerGame[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [viewingSession, setViewingSession] = useState<PokerSession | null>(null);
  const [editingSession, setEditingSession] = useState<PokerSession | null>(null);
  const [pendingDeleteSession, setPendingDeleteSession] = useState<PokerSession | null>(null);

  const { accounts: financialAccounts } = useFinancialAccounts();
  const cashAccounts = financialAccounts.filter((a) => a.savingsAccountId);

  const form = usePokerSessionForm({
    enabled,
    locations,
    games,
    setLocations,
    setGames,
  });

  const load = useCallback(
    async (append: boolean) => {
      if (!enabled) return;
      setLoading(true);
      setLoadError("");
      const { from, to } = monthBounds();
      const qs = new URLSearchParams({
        from,
        to,
        limit: "50",
        offset: String(append ? offset : 0),
      });
      try {
        const { res, data } = await fetchJson<{
          items?: PokerSession[];
          nextOffset?: number | null;
          total?: number;
          locations?: string[];
          games?: PokerGame[];
          error?: string;
        }>(`/api/poker?${qs}`, { credentials: "include" });
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to load poker sessions");
        }
        setItems((prev) => (append ? [...prev, ...(data.items ?? [])] : data.items ?? []));
        setTotal(data.total ?? 0);
        if (!append) {
          setOffset(data.items?.length ?? 0);
          if (data.locations) setLocations(data.locations);
          if (data.games) setGames(data.games);
        } else if (data.nextOffset != null) {
          setOffset(data.nextOffset);
        }
        console.info("[TabPoker] loaded", { count: data.items?.length, total: data.total });
      } catch (e) {
        console.error("[TabPoker] load failed", e);
        setLoadError(errorMessage(e, "Failed to load poker sessions"));
      } finally {
        setLoading(false);
      }
    },
    [enabled, offset]
  );

  useEffect(() => {
    setOffset(0);
    void load(false);
    // Reload when sign-in becomes available; offset reset is intentional on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- enabled gate only
  }, [enabled]);

  const saveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = await form.saveSession();
    if (!saved) return;

    setItems((prev) => [saved, ...prev]);
    setTotal((t) => t + 1);
    console.info("[TabPoker] added session", { id: saved.id });
    if (saved.financialAccountId && saved.savingsTransactionId) {
      dispatchDomainEvent("savings:changed");
    }
    form.resetForm();
  };

  const removeSession = async (session: PokerSession) => {
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/poker/${session.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(data.error ?? "Failed to delete");
      setItems((prev) => prev.filter((x) => x.id !== session.id));
      setTotal((t) => Math.max(0, t - 1));
      setViewingSession(null);
      setEditingSession(null);
      dispatchDomainEvent("savings:changed");
      console.info("[TabPoker] deleted session", { id: session.id });
    } catch (err) {
      console.error("[TabPoker] delete failed", err);
      alert(err instanceof Error ? err.message : "Failed to delete session");
    }
  };

  const openSession = (session: PokerSession) => {
    setViewingSession(session);
    console.info("[TabPoker] view session", { id: session.id });
  };

  const monthProfit = items.reduce((s, x) => s + pokerProfitSgd(x), 0);
  const monthHours = items.reduce((s, x) => s + (x.hours ?? 0), 0);
  const hourly = monthHours > 0 ? monthProfit / monthHours : null;

  if (!enabled) {
    return (
      <section className="panel on">
        <p className="note">Sign in to track poker sessions in the cloud. Records stay private to you.</p>
      </section>
    );
  }

  return (
    <section className="panel on">
      <div
        className="toolbar"
        style={{ marginBottom: 16, marginTop: 0, width: "100%", justifyContent: "flex-end", gap: 12 }}
      >
        <button type="button" className="btn ghost sm" onClick={() => setManageOpen(true)}>
          Manage games &amp; locations
        </button>
        <Link href="/poker/stats" className="btn ghost sm">
          View statistics
        </Link>
      </div>

      {manageOpen ? (
        <PokerManageCatalogModal
          onClose={() => setManageOpen(false)}
          onChanged={() => {
            void load(false);
            console.info("[TabPoker] catalog changed, reloaded");
          }}
        />
      ) : null}
      <div className="grid g3">
        <div className="stat accent">
          <div className="lbl">P/L this month (SGD, loaded)</div>
          <div className="val">{formatPl(monthProfit)}</div>
        </div>
        <div className="stat">
          <div className="lbl">Sessions</div>
          <div className="val">
            {items.length} / {total}
          </div>
        </div>
        <div className="stat">
          <div className="lbl">Hourly (loaded)</div>
          <div className="val">{hourly != null ? formatPl(hourly) : "—"}</div>
        </div>
      </div>

      <h2>Log session</h2>
      <PokerSessionForm
        form={form}
        cashAccounts={cashAccounts}
        onSubmit={(e) => void saveSession(e)}
      />

      <h2>Recent sessions</h2>
      {loading && items.length === 0 ? (
        <div className="card">
          <p className="loading">Loading…</p>
        </div>
      ) : loadError && items.length === 0 ? (
        <div className="card">
          <ErrorState message={loadError} onRetry={() => void load(false)} />
        </div>
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState
            emoji="🃏"
            title="No sessions this month"
          >
            Log a session above and it will show up here.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="poker-recent-cards poker-only-mobile">
            {items.map((x) => {
              const outLabel = formatSessionReturnCell(x);
              return (
                <PokerSessionMobileCard
                  key={x.id}
                  session={x}
                  outLabel={outLabel}
                  resultLabel={tournamentResultLabel(x)}
                  onClick={() => openSession(x)}
                />
              );
            })}
          </div>
          <div className="card table-scroll poker-recent-table poker-only-desktop">
            <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Type</th>
                <th>Location</th>
                <th>Game / event</th>
                <th className="num">Buy-in</th>
                <th className="num">Cash-out / won</th>
                <th className="num">P/L</th>
                <th>Result</th>
                <th className="num">Hrs</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => {
                const outLabel = formatSessionReturnCell(x);
                return (
                  <tr
                    key={x.id}
                    className="poker-recent-row--clickable"
                    tabIndex={0}
                    role="button"
                    aria-label={`View ${x.sessionType === "tournament" ? "tournament" : "cash"} session`}
                    onClick={() => openSession(x)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openSession(x);
                      }
                    }}
                  >
                    <td>{formatPokerPlayedAtDisplay(x.playedAt)}</td>
                    <td>{x.sessionType === "tournament" ? "MTT" : "Cash"}</td>
                    <td>{x.location || "—"}</td>
                    <td>
                      {x.sessionType === "tournament" && x.tournamentName ? (
                        <span>
                          {x.tournamentName}
                          <div className="note">{sessionGameLabel(x)}</div>
                        </span>
                      ) : (
                        sessionGameLabel(x)
                      )}
                    </td>
                    <td className="num">{formatSessionAmountWithSgd(x.buyIn, x)}</td>
                    <td className="num">{outLabel}</td>
                    <td className="num">{formatSessionPlCell(x)}</td>
                    <td>{tournamentResultLabel(x)}</td>
                    <td className="num">{x.hours != null ? x.hours : "—"}</td>
                    <td>{x.note || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
            </table>
          </div>
          {items.length < total ? (
            <button
              type="button"
              className="btn ghost sm"
              style={{ marginTop: 12 }}
              disabled={loading}
              onClick={() => void load(true)}
            >
              {loading ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </>
      )}

      {viewingSession && !editingSession ? (
        <PokerSessionDetailModal
          session={viewingSession}
          onClose={() => setViewingSession(null)}
          onEdit={() => {
            setEditingSession(viewingSession);
            setViewingSession(null);
            console.info("[TabPoker] edit from detail", { id: viewingSession.id });
          }}
          onDelete={() => setPendingDeleteSession(viewingSession)}
        />
      ) : null}

      {pendingDeleteSession ? (
        <ConfirmDeleteModal
          title="Delete poker session?"
          message="Delete this poker session? This can't be undone."
          onCancel={() => setPendingDeleteSession(null)}
          onConfirm={() => {
            const s = pendingDeleteSession;
            setPendingDeleteSession(null);
            void removeSession(s);
          }}
        />
      ) : null}

      {editingSession ? (
        <PokerSessionEditModal
          session={editingSession}
          onClose={() => setEditingSession(null)}
          onSaved={(updated) => {
            setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
            setEditingSession(null);
            console.info("[TabPoker] updated session", { id: updated.id });
          }}
        />
      ) : null}
    </section>
  );
}
