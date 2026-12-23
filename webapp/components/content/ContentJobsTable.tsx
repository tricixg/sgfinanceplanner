"use client";

import { useState } from "react";
import {
  fmtMoney,
  isAwaitingPayout,
  isOverdue,
  nextDue,
  paymentStatus,
  type PaymentStatus,
} from "@/lib/content/calc";
import {
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  type ContentJob,
  type ContentStage,
} from "@/lib/content/types";
import { fmtOncallDay } from "@/lib/oncall/format";

type Props = {
  jobs: ContentJob[];
  today: string;
  empty: string;
  onOpen: (job: ContentJob) => void;
  onStage: (job: ContentJob, stage: ContentStage) => Promise<void>;
  onRecordPayout: (job: ContentJob) => void;
};

const PAYMENT: Record<PaymentStatus, { label: string; tone: string }> = {
  barter: { label: "Barter", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  "no-fee": { label: "No fee set", tone: "neutral" },
  pending: { label: "Pending", tone: "watch" },
  received: { label: "Received", tone: "good" },
};

export function platformLabels(job: ContentJob): string {
  return CONTENT_PLATFORMS.filter((p) => job.platforms.includes(p.id))
    .map((p) => p.label)
    .join(", ");
}

export function ContentJobsTable({ jobs, today, empty, onOpen, onStage, onRecordPayout }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const changeStage = async (job: ContentJob, stage: ContentStage) => {
    setBusyId(job.id);
    try {
      await onStage(job, stage);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="table-scroll oncall-table-wrap">
      <table className="oncall-table content-table">
        <thead>
          <tr>
            <th className="left">Job</th>
            <th className="left">Stage</th>
            <th className="left">Date</th>
            <th className="num">Fee</th>
            <th className="left">Payment</th>
          </tr>
        </thead>
        <tbody>
          {jobs.length === 0 ? (
            <tr>
              <td colSpan={5} className="oncall-empty">
                {empty}
              </td>
            </tr>
          ) : null}
          {jobs.map((j) => {
            const due = nextDue(j);
            const overdue = isOverdue(j, today);
            const pay = PAYMENT[paymentStatus(j)];
            const sub = [
              platformLabels(j),
              j.videos.length
                ? `${j.videos.filter((v) => v.status === "done").length}/${j.videos.length} videos`
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <tr key={j.id}>
                <td className="left">
                  <button type="button" className="content-name" onClick={() => onOpen(j)}>
                    {j.name}
                  </button>
                  {sub ? <span className="oncall-note-line">{sub}</span> : null}
                </td>
                <td className="left">
                  <select
                    aria-label={`Stage of ${j.name}`}
                    value={j.stage}
                    disabled={busyId === j.id}
                    onChange={(e) => void changeStage(j, e.target.value as ContentStage)}
                  >
                    {CONTENT_STAGES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="left oncall-nowrap">
                  {due ? (
                    <>
                      {due.kind} {fmtOncallDay(due.date)}
                      {overdue ? <span className="status-pill risk content-overdue">Overdue</span> : null}
                    </>
                  ) : j.postingOn ? (
                    `${j.stage === "posted" || j.stage === "done" ? "Posted" : "Planned"} ${fmtOncallDay(j.postingOn)}`
                  ) : (
                    "–"
                  )}
                </td>
                <td className="num">{j.fee === null ? "–" : fmtMoney(j.fee, j.currency)}</td>
                <td className="left oncall-nowrap">
                  <span className={`status-pill ${pay.tone}`}>{pay.label}</span>
                  {isAwaitingPayout(j) ? (
                    <>
                      <button
                        type="button"
                        className="btn ghost sm content-pay-btn"
                        onClick={() => onRecordPayout(j)}
                      >
                        Record payout
                      </button>
                      {j.paymentOn ? (
                        <span className="oncall-note-line">Expected {fmtOncallDay(j.paymentOn)}</span>
                      ) : null}
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
