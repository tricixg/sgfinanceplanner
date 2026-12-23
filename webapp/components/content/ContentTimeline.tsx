"use client";

import { EmptyState } from "@/components/ui/States";
import { groupByPostingMonth, isOverdue } from "@/lib/content/calc";
import { CONTENT_STAGES, type ContentJob } from "@/lib/content/types";
import { fmtOncallDay, fmtSalaryMonth } from "@/lib/oncall/format";

type Props = { jobs: ContentJob[]; today: string; onOpen: (job: ContentJob) => void };

/** Open jobs down the page by posting date, a heading per month. */
export function ContentTimeline({ jobs, today, onOpen }: Props) {
  if (!jobs.length) {
    return (
      <EmptyState icon="calendar" title="Nothing scheduled">
        Open jobs show here by posting date.
      </EmptyState>
    );
  }
  return (
    <div className="content-timeline">
      {groupByPostingMonth(jobs).map((g) => (
        <section key={g.ym || "none"}>
          <h3>{g.ym ? fmtSalaryMonth(g.ym) : "No posting date"}</h3>
          <ul>
            {g.jobs.map((j) => (
              <li key={j.id} className={isOverdue(j, today) ? "late" : undefined}>
                <span className="content-tl-date">{j.postingOn ? fmtOncallDay(j.postingOn) : "–"}</span>
                <button type="button" className="content-name" onClick={() => onOpen(j)}>
                  {j.name}
                </button>
                <span className="oncall-hint">
                  {CONTENT_STAGES.find((s) => s.id === j.stage)?.label}
                  {isOverdue(j, today) ? " · Overdue" : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
