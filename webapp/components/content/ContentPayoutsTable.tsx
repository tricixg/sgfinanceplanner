"use client";

import type { ContentJob, ContentPayout } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import { fmtOncallDay } from "@/lib/oncall/format";

type Props = {
  payouts: ContentPayout[];
  jobs: ContentJob[];
  onDelete: (payout: ContentPayout) => void;
};

export function ContentPayoutsTable({ payouts, jobs, onDelete }: Props) {
  const list = [...payouts].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  return (
    <div className="table-scroll oncall-table-wrap">
      <table className="oncall-table content-table">
        <thead>
          <tr>
            <th className="left">Received</th>
            <th className="left">Covers</th>
            <th className="num">Amount</th>
            <th className="left">Deposit</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.length === 0 ? (
            <tr>
              <td colSpan={5} className="oncall-empty">
                No payouts recorded yet. When a client pays, press Record payout.
              </td>
            </tr>
          ) : null}
          {list.map((p) => (
            <tr key={p.id}>
              <td className="left">{fmtOncallDay(p.receivedOn)}</td>
              <td className="left">
                {jobs
                  .filter((j) => j.payoutId === p.id)
                  .map((j) => j.name)
                  .join(", ") || "–"}
              </td>
              <td className="num">
                <b>{fmt2(p.amount)}</b>
              </td>
              <td className="left">
                {!p.savingsTransactionId
                  ? "Deleted in Transactions"
                  : p.createdDeposit
                    ? "Added here"
                    : "Linked"}
              </td>
              <td>
                <div className="oncall-actions">
                  <button type="button" className="btn del sm" onClick={() => onDelete(p)}>
                    {p.createdDeposit ? "Delete" : "Unlink"}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
