"use client";

import { useMemo, useState } from "react";
import { ContentEarningsChart } from "@/components/content/ContentEarningsChart";
import {
  fmtFeeTotal,
  fmtMoney,
  isOverdue,
  jobDate,
  jobsAwaitingPayout,
  jobsToDo,
  nextDue,
  paymentStatus,
} from "@/lib/content/calc";
import { commissionStatus, sumCommission } from "@/lib/content/commission";
import {
  earningsByBrand,
  earningsSeries,
  earningsYears,
  listEarnings,
  sumEarnings,
} from "@/lib/content/earnings";
import type { CommissionWeek, ContentJob, ContentPayout } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import { fmtOncallDay, plural } from "@/lib/oncall/format";

type Props = {
  jobs: ContentJob[];
  payouts: ContentPayout[];
  commissions: CommissionWeek[];
  today: string;
  onOpenJob: (job: ContentJob) => void;
  onRecordPayout: (job: ContentJob) => void;
  onAllJobs: () => void;
};

const NEXT_LIMIT = 8;
const BRAND_LIMIT = 6;

/** Breaks only between currencies: "USD 180.00" stays on one line. */
const feeTotal = (jobs: ContentJob[]) => fmtFeeTotal(jobs).replace(/ (?=\d)/g, "\u00a0");

export function ContentOverview({
  jobs,
  payouts,
  commissions,
  today,
  onOpenJob,
  onRecordPayout,
  onAllJobs,
}: Props) {
  // "" = all time.
  const [year, setYear] = useState(today.slice(0, 4));
  const all = useMemo(() => listEarnings(jobs, payouts, commissions), [jobs, payouts, commissions]);
  const earned = useMemo(() => all.filter((e) => e.date.startsWith(year)), [all, year]);
  const points = useMemo(() => earningsSeries(earned, year || null, today), [earned, year, today]);

  const total = sumEarnings(earned);
  const fromJobs = earned.filter((e) => e.source === "jobs");
  const fromCommission = earned.filter((e) => e.source === "commission");
  const parts = [
    {
      id: "jobs",
      label: "Brand jobs",
      total: sumEarnings(fromJobs),
      note: plural(fromJobs.filter((e) => e.job).length, "paid job"),
    },
    {
      id: "commission",
      label: "Shopee commission",
      total: sumEarnings(fromCommission),
      note: plural(fromCommission.length, "week"),
    },
  ];

  const awaiting = jobsAwaitingPayout(jobs);
  const todo = jobsToDo(jobs);
  const unfinished = todo.filter((j) => paymentStatus(j) === "pending");
  const pendingWeeks = commissions.filter((w) => commissionStatus(w) === "pending");
  const next = [...todo, ...awaiting];

  const brands = earningsByBrand(earned);
  const others = brands.slice(BRAND_LIMIT);
  const ranked =
    others.length > 1
      ? [
          ...brands.slice(0, BRAND_LIMIT),
          {
            brand: `${others.length} other brands`,
            total: Math.round(others.reduce((s, b) => s + b.total, 0) * 100) / 100,
          },
        ]
      : brands;
  const top = Math.max(...ranked.map((b) => b.total), 0.01);
  const period = year ? `in ${year}` : "all time";

  return (
    <>
      <label className="content-year">
        <span className="oncall-lbl">Show</span>
        <select value={year} onChange={(e) => setYear(e.target.value)}>
          {earningsYears(all, today).map((y) => (
            <option key={y}>{y}</option>
          ))}
          <option value="">All time</option>
        </select>
      </label>

      <div className="content-duo">
        <section className="card content-total">
          <h3>Total earned {period}</h3>
          <div className="content-total-val num">{fmt2(total)}</div>
          {total > 0 ? (
            <div className="content-split" aria-hidden="true">
              {parts.map((p) =>
                p.total ? <span key={p.id} className={p.id} style={{ flexGrow: p.total }} /> : null,
              )}
            </div>
          ) : null}
          <div className="content-parts">
            {parts.map((p) => (
              <div key={p.id}>
                <span className={`content-key ${p.id}`}>{p.label}</span>
                <b className="num">{fmt2(p.total)}</b>
                <span className="oncall-hint">{p.note}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <h3>Still to come</h3>
          <ul className="content-list">
            <li>
              <span>
                <b>Waiting to be paid</b>
                <span className="oncall-hint">{plural(awaiting.length, "finished job")}</span>
              </span>
              <b className="num">{feeTotal(awaiting)}</b>
            </li>
            <li>
              <span>
                <b>Jobs not finished</b>
                <span className="oncall-hint">{plural(unfinished.length, "job")} with a fee</span>
              </span>
              <b className="num">{feeTotal(unfinished)}</b>
            </li>
            {pendingWeeks.length ? (
              <li>
                <span>
                  <b>Shopee commission</b>
                  <span className="oncall-hint">{plural(pendingWeeks.length, "week")} not paid yet</span>
                </span>
                <b className="num">{fmt2(sumCommission(pendingWeeks))}</b>
              </li>
            ) : null}
          </ul>
          <p className="oncall-hint">As of today, whichever year is shown.</p>
        </section>
      </div>

      <section className="card content-earnings">
        <h3>Earnings by {year ? "month" : "year"}</h3>
        {total > 0 ? (
          <ContentEarningsChart points={points} by={year ? "month" : "year"} />
        ) : (
          <p className="oncall-hint">Nothing received {year ? period : "yet"}.</p>
        )}
      </section>

      <div className="content-duo">
        <section className="card">
          <h3>What to do next</h3>
          {next.length === 0 ? (
            <p className="oncall-hint">Nothing to do, and nothing is owed to you.</p>
          ) : null}
          <ul className="content-list">
            {next.slice(0, NEXT_LIMIT).map((j) => {
              const due = nextDue(j);
              const owed = awaiting.includes(j);
              const when = due
                ? `${due.kind} ${fmtOncallDay(due.date)}`
                : owed
                  ? `Finished, dated ${fmtOncallDay(jobDate(j))}`
                  : "No date set";
              return (
                <li key={j.id}>
                  <span>
                    <button type="button" className="content-name" onClick={() => onOpenJob(j)}>
                      {j.name}
                    </button>
                    <span className="oncall-hint">
                      {when}
                      {j.payType === "barter"
                        ? " · Barter"
                        : j.fee
                          ? ` · ${fmtMoney(j.fee, j.currency)}`
                          : ""}
                      {owed ? " not paid yet" : ""}
                    </span>
                    {isOverdue(j, today) ? <span className="status-pill risk">Overdue</span> : null}
                  </span>
                  {owed ? (
                    <button type="button" className="btn ghost sm" onClick={() => onRecordPayout(j)}>
                      Record payout
                    </button>
                  ) : (
                    <button type="button" className="btn ghost sm" onClick={() => onOpenJob(j)}>
                      Open job
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {next.length > NEXT_LIMIT ? (
            <button type="button" className="btn ghost sm" onClick={onAllJobs}>
              See all {next.length}
            </button>
          ) : null}
        </section>

        <section className="card">
          <h3>Who paid you</h3>
          <p className="oncall-hint">Brand jobs, {period}</p>
          <ul className="content-rank">
            {ranked.map((b) => (
              <li key={b.brand}>
                <span>{b.brand}</span>
                <span className="content-rank-bar" aria-hidden="true">
                  <span style={{ width: `${(b.total / top) * 100}%` }} />
                </span>
                <b className="num">{fmt2(b.total)}</b>
              </li>
            ))}
          </ul>
          {ranked.length === 0 ? <p className="oncall-hint">No paid jobs.</p> : null}
        </section>
      </div>
      <p className="oncall-foot">
        Payouts count at the amount that reached your account. A paid job without a payout counts on its
        payment date, or its own date if it has none. Cancelled and barter jobs are never counted.
      </p>
    </>
  );
}
