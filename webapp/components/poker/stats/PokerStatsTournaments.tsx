"use client";

import { useMemo } from "react";
import { buildTournamentStats } from "@/lib/poker/tournament-stats";
import type { PokerSession } from "@/lib/poker/types";
import { formatPct, formatPlShort, plClass } from "@/components/poker/stats/format";

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function PokerStatsTournaments({ sessions }: { sessions: PokerSession[] }) {
  const { summary, bySeries } = useMemo(() => buildTournamentStats(sessions), [sessions]);
  if (summary.sessions === 0) return null;

  const facts: [string, string][] = [
    ["In the money", formatPct(summary.itmPct)],
    ["Placed / busted", `${summary.placed} / ${summary.busted}`],
    ["Avg finish", summary.avgPlace != null ? summary.avgPlace.toFixed(1) : "—"],
    ["Prizes", money(summary.amountWonTotal)],
    ["Bounties", money(summary.bountyTotal)],
    ["Rebuys", money(summary.rebuyTotal)],
  ];

  return (
    <section className="card">
      <h3>Tournaments</h3>
      <dl className="poker-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="table-scroll poker-dash-table">
        <table>
          <thead>
            <tr>
              <th>Series</th>
              <th className="num">Placed</th>
              <th className="num">Buy-in</th>
              <th className="num">Profit</th>
            </tr>
          </thead>
          <tbody>
            {bySeries.map((row) => (
              <tr key={row.key}>
                <td>{row.label}</td>
                <td className="num">
                  {row.placed} of {row.sessions}
                </td>
                <td className="num">{money(row.buyIn)}</td>
                <td className={`num ${plClass(row.netProfit)}`}>{formatPlShort(row.netProfit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
