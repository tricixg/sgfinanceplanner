"use client";

import { useState } from "react";
import {
  fmtMoney,
  isAwaitingPayout,
  isOverdue,
  jobDate,
  jobStatus,
  nextDue,
  paidOn,
  type JobSort,
  type JobStatus,
} from "@/lib/content/calc";
import {
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  type ContentJob,
  type ContentPayout,
  type ContentStage,
} from "@/lib/content/types";
import { fmtOncallDay } from "@/lib/oncall/format";

type Props = {
  jobs: ContentJob[];
  payouts: ContentPayout[];
  sort: JobSort;
  onSort: (sort: JobSort) => void;
  today: string;
  empty: string;
  onOpen: (job: ContentJob) => void;
  onStage: (job: ContentJob, stage: ContentStage) => Promise<void>;
  onRecordPayout: (job: ContentJob) => void;
};

export const JOB_STATUS: Record<JobStatus, { label: string; tone: string }> = {
  open: { label: "Not finished", tone: "neutral" },
  owed: { label: "Waiting to be paid", tone: "watch" },
  paid: { label: "Paid", tone: "good" },
  "no-fee": { label: "No fee set", tone: "neutral" },
  barter: { label: "Barter", tone: "neutral" },
  kiv: { label: "On hold", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const SORTS: { key: JobSort["key"]; label: string; className: string }[] = [
  { key: "name", label: "Job", className: "left" },
  { key: "date", label: "Date", className: "left" },
  { key: "fee", label: "Fee", className: "num" },
];

/** What the job's own date is, once no deadline is left. */
function dateLabel(j: ContentJob): string {
  const done = j.stage === "posted" || j.stage === "done";
  const kind = j.postingOn
    ? done
      ? "Posted"
      : "Planned"
    : j.submissionOn
      ? "Submission"
      : j.filmingOn
        ? "Filming"
        : "Added";
  return `${kind} ${fmtOncallDay(jobDate(j))}`;
}

export function platformLabels(job: ContentJob): string {
  return CONTENT_PLATFORMS.filter((p) => job.platforms.includes(p.id))
    .map((p) => p.label)
    .join(", ");
}

export function ContentJobsTable({
  jobs,
  payouts,
  sort,
  onSort,
  today,
  empty,
  onOpen,
  onStage,
  onRecordPayout,
}: Props) {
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
            {SORTS.map((s) => (
              <th
                key={s.key}
                className={s.className}
                aria-sort={sort.key !== s.key ? "none" : sort.desc ? "descending" : "ascending"}
              >
                <button
                  type="button"
                  className="content-sort"
                  onClick={() =>
                    onSort({ key: s.key, desc: sort.key === s.key ? !sort.desc : s.key !== "name" })
                  }
                >
                  {s.label}
                  <span aria-hidden="true">{sort.key === s.key ? (sort.desc ? " ↓" : " ↑") : ""}</span>
                </button>
              </th>
            ))}
            <th className="left">Stage</th>
            <th className="left">Status</th>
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
            const status = JOB_STATUS[jobStatus(j)];
            const paid = paidOn(j, payouts);
            const sub = [
              j.brand && j.brand !== j.name ? j.brand : "",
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
                <td className="left oncall-nowrap">
                  {due ? (
                    <>
                      {due.kind} {fmtOncallDay(due.date)}
                      {overdue ? <span className="status-pill risk content-overdue">Overdue</span> : null}
                    </>
                  ) : (
                    dateLabel(j)
                  )}
                </td>
                <td className="num">{j.fee === null ? "–" : fmtMoney(j.fee, j.currency)}</td>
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
                  <span className={`status-pill ${status.tone}`}>{status.label}</span>
                  {paid ? <span className="oncall-note-line">{fmtOncallDay(paid)}</span> : null}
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
