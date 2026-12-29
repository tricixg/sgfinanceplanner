"use client";

import { EmptyState } from "@/components/ui/States";
import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import type { CashbackSummary } from "@/lib/credit-cards/cashback";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { errorMessage } from "@/lib/ui/notify";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { fmtCardDate } from "@/components/credit-cards/card-ui";

function monthShort(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-SG", { month: "short", year: "2-digit" });
}

/** Cashback earned per card and per month, from the amounts entered on statements. */
export function CardCashbackSummary() {
  const [summary, setSummary] = useState<CashbackSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { res, data } = await fetchJson<{
        configured?: boolean;
        summary?: CashbackSummary;
        error?: string;
      }>("/api/credit-cards/cashback", { credentials: "include" });
      if (!res.ok) {
        console.error("[CardCashbackSummary] load failed", data.error);
        setLoadError(data.error ?? "Couldn't load your cashback totals.");
        return;
      }
      setSummary(data.summary ?? null);
      console.info("[CardCashbackSummary] loaded", { cards: data.summary?.cards.length ?? 0 });
    } catch (e) {
      console.error("[CardCashbackSummary] load error", e);
      setLoadError(errorMessage(e, "Couldn't load your cashback totals."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent(["cards:changed"], () => void load());

  if (loading) return <p className="note">Loading cashback…</p>;
  if (loadError) {
    return (
      <LoadErrorCallout
        title="Couldn’t load your cashback totals."
        message={loadError}
        onRetry={() => void load()}
      >
        Nothing has been changed.
      </LoadErrorCallout>
    );
  }
  if (!summary || summary.cards.length === 0) {
    return (
      <div className="card">
        <EmptyState
          emoji="💵"
          title="No cashback entered yet"
        >
          Add the cashback credited in the Cashback column of each statement below; it adds up here
          and counts as Cashback income.
        </EmptyState>
      </div>
    );
  }

  const monthsWithCashback = summary.monthly.filter((m) => m.total > 0);

  return (
    <>
      <div className="grid g3" style={{ marginBottom: 12 }}>
        <div className="stat accent">
          <div className="lbl">Cashback this year</div>
          <div className="val">{fmt2(summary.totals.thisYear)}</div>
        </div>
        <div className="stat">
          <div className="lbl">Last 12 months</div>
          <div className="val">{fmt2(summary.totals.last12Months)}</div>
          <div className="note">
            {monthsWithCashback.length > 0
              ? `avg ${fmt2(summary.totals.last12Months / 12)} / month`
              : "None in the last 12 months"}
          </div>
        </div>
        <div className="stat">
          <div className="lbl">All time</div>
          <div className="val">{fmt2(summary.totals.lifetime)}</div>
        </div>
      </div>

      <div className="card table-scroll" style={{ marginBottom: 12 }}>
        <table>
          <thead>
            <tr>
              <th>Card</th>
              <th className="num">This year</th>
              <th className="num">Last 12 months</th>
              <th className="num">All time</th>
              <th className="num">Statements</th>
              <th>Last credited</th>
            </tr>
          </thead>
          <tbody>
            {summary.cards.map((c) => (
              <tr key={c.creditCardId}>
                <td>{c.cardName}</td>
                <td className="num">{fmt2(c.thisYear)}</td>
                <td className="num">{fmt2(c.last12Months)}</td>
                <td className="num">{fmt2(c.lifetime)}</td>
                <td className="num">
                  {c.statementsLogged}
                  {c.zeroMonths > 0 ? (
                    <div
                      className="note"
                      title="Statements entered as $0, often a missed minimum spend"
                    >
                      {c.zeroMonths} with none
                    </div>
                  ) : null}
                </td>
                <td>{c.lastCreditedAt ? fmtCardDate(c.lastCreditedAt) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card table-scroll">
        <table>
          <thead>
            <tr>
              <th>Month</th>
              {summary.monthly.map((m) => (
                <th key={m.ym} className="num">
                  {monthShort(m.ym)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Cashback</td>
              {summary.monthly.map((m) => (
                <td key={m.ym} className="num">
                  {m.total > 0 ? fmt2(m.total) : "—"}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
