"use client";

import { useState } from "react";
import {
  boardLanes,
  fmtFeeTotal,
  fmtMoney,
  isAwaitingPayout,
  isOverdue,
  jobDate,
  nextDue,
  paidOn,
  type BoardLane,
} from "@/lib/content/calc";
import { CONTENT_STAGES, type ContentJob, type ContentPayout, type ContentStage } from "@/lib/content/types";
import { fmtOncallDay, plural } from "@/lib/oncall/format";

type Props = {
  jobs: ContentJob[];
  payouts: ContentPayout[];
  today: string;
  onOpen: (job: ContentJob) => void;
  onStage: (job: ContentJob, stage: ContentStage) => Promise<void>;
  onRecordPayout: (job: ContentJob) => void;
};

const FINISHED_LIMIT = 5;

const LANES: Record<BoardLane["id"], string> = {
  todo: "To do",
  made: "Filmed or edited",
  owed: "Waiting to be paid",
  finished: "Finished",
};

export function ContentBoard({ jobs, payouts, today, onOpen, onStage, onRecordPayout }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const changeStage = async (job: ContentJob, stage: ContentStage) => {
    setBusyId(job.id);
    try {
      await onStage(job, stage);
    } finally {
      setBusyId(null);
    }
  };

  const when = (j: ContentJob) => {
    const paid = paidOn(j, payouts);
    if (paid) return `Paid ${fmtOncallDay(paid)}`;
    const due = nextDue(j);
    if (due) return `${due.kind} ${fmtOncallDay(due.date)}`;
    if (j.stage !== "posted" && j.stage !== "done") return "No date set";
    return j.postingOn ? `Posted ${fmtOncallDay(j.postingOn)}` : fmtOncallDay(jobDate(j));
  };

  return (
    <div className="content-board">
      {boardLanes(jobs, payouts, FINISHED_LIMIT).map((lane) => (
        <section key={lane.id} className="content-lane">
          <h3>{LANES[lane.id]}</h3>
          <p className="oncall-hint">
            {lane.id === "finished"
              ? `Latest ${FINISHED_LIMIT}`
              : `${plural(lane.jobs.length, "job")}${
                  lane.jobs.some((j) => j.fee && j.payType === "paid")
                    ? ` · ${fmtFeeTotal(lane.jobs.filter((j) => j.payType === "paid"))}`
                    : ""
                }`}
          </p>
          <ul>
            {lane.jobs.map((j) => (
              <li key={j.id}>
                <button type="button" className="content-name" onClick={() => onOpen(j)}>
                  {j.name}
                </button>
                <div className="content-lane-meta">
                  <span className="oncall-hint">{when(j)}</span>
                  <span className="num">
                    {j.payType === "barter" ? "Barter" : j.fee ? fmtMoney(j.fee, j.currency) : "No fee set"}
                  </span>
                </div>
                {isOverdue(j, today) ? <span className="status-pill risk">Overdue</span> : null}
                {j.stage === "done" && lane.id === "finished" ? null : (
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
                )}
                {isAwaitingPayout(j) ? (
                  <button type="button" className="btn ghost sm" onClick={() => onRecordPayout(j)}>
                    Record payout
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {lane.jobs.length === 0 ? <p className="oncall-hint">No jobs here.</p> : null}
        </section>
      ))}
    </div>
  );
}
