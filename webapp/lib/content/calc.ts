import type { ContentJob, ContentPayout, ContentStage } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";

export type PaymentStatus = "barter" | "cancelled" | "no-fee" | "pending" | "received";

const CLOSED: readonly ContentStage[] = ["kiv", "done", "cancelled"];

export function isOpen(job: ContentJob): boolean {
  return !CLOSED.includes(job.stage);
}

export function paymentStatus(job: ContentJob): PaymentStatus {
  if (job.payType === "barter") return "barter";
  if (job.payoutId) return "received";
  // A cancelled job never counts as earnings, even if it was ticked as paid.
  if (job.stage === "cancelled") return "cancelled";
  if (job.received) return "received";
  return job.fee ? "pending" : "no-fee";
}

/** Work is finished and the money hasn't arrived. */
export function isAwaitingPayout(job: ContentJob): boolean {
  return (job.stage === "posted" || job.stage === "done") && paymentStatus(job) === "pending";
}

export type DueDate = { kind: "Submit" | "Post" | "Film" | "Insights"; date: string };

/** The next deadline that the job's stage hasn't passed yet. */
export function nextDue(job: ContentJob): DueDate | null {
  const dates: { kind: DueDate["kind"]; date: string | null }[] = [];
  if (job.stage === "waiting" || job.stage === "todo") {
    dates.push({ kind: "Film", date: job.filmingOn });
  }
  if (["waiting", "todo", "filmed"].includes(job.stage)) {
    dates.push({ kind: "Submit", date: job.submissionOn });
  }
  if (["waiting", "todo", "filmed", "edited"].includes(job.stage)) {
    dates.push({ kind: "Post", date: job.postingOn });
  }
  if (job.stage === "posted") dates.push({ kind: "Insights", date: job.insightsOn });
  const set = dates.filter((d): d is DueDate => Boolean(d.date));
  return set.sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
}

export function isOverdue(job: ContentJob, today: string): boolean {
  const due = nextDue(job);
  return due !== null && due.date < today;
}

/** The job's own date: posting, else submission, filming or the day it was added. */
export function jobDate(job: ContentJob): string {
  return job.postingOn ?? job.submissionOn ?? job.filmingOn ?? job.createdOn;
}

const LAST = "9999";
const byText = (key: (j: ContentJob) => string) => (a: ContentJob, b: ContentJob) =>
  key(a).localeCompare(key(b)) || a.name.localeCompare(b.name);

/** Open jobs by posting date, undated last. */
export function timelineJobs(jobs: ContentJob[]): ContentJob[] {
  return jobs.filter(isOpen).sort(byText((j) => j.postingOn ?? LAST));
}

/** Open jobs with work left, soonest deadline first. Jobs only waiting for money are not here. */
export function jobsToDo(jobs: ContentJob[]): ContentJob[] {
  return jobs
    .filter((j) => isOpen(j) && !isAwaitingPayout(j))
    .sort(byText((j) => nextDue(j)?.date ?? LAST));
}

export function jobsAwaitingPayout(jobs: ContentJob[]): ContentJob[] {
  return jobs.filter(isAwaitingPayout).sort(byText((j) => j.paymentOn ?? jobDate(j)));
}

/** Day the money came in: the payout's date, else the payment date on a job marked as paid. */
export function paidOn(job: ContentJob, payouts: ContentPayout[]): string | null {
  if (paymentStatus(job) !== "received") return null;
  return payouts.find((p) => p.id === job.payoutId)?.receivedOn ?? job.paymentOn;
}

export type BoardLane = { id: "todo" | "made" | "owed" | "finished"; jobs: ContentJob[] };

/** Every open or unpaid job once, plus the newest `finishedLimit` finished ones. */
export function boardLanes(jobs: ContentJob[], payouts: ContentPayout[], finishedLimit: number): BoardLane[] {
  const todo = jobsToDo(jobs);
  const ended = (j: ContentJob) => paidOn(j, payouts) ?? jobDate(j);
  return [
    { id: "todo", jobs: todo.filter((j) => j.stage === "waiting" || j.stage === "todo") },
    { id: "made", jobs: todo.filter((j) => j.stage === "filmed" || j.stage === "edited") },
    { id: "owed", jobs: jobsAwaitingPayout(jobs) },
    {
      id: "finished",
      jobs: [
        // Posted with nothing owed (barter, or paid up front) can still have insights to send.
        ...todo.filter((j) => j.stage === "posted"),
        ...jobs
          .filter((j) => j.stage === "done" && !isAwaitingPayout(j))
          .sort((a, b) => ended(b).localeCompare(ended(a)) || a.name.localeCompare(b.name))
          .slice(0, finishedLimit),
      ],
    },
  ];
}

export type JobStatus = "open" | "owed" | "paid" | "no-fee" | "barter" | "kiv" | "cancelled";

/** One status per job for the All jobs list. */
export function jobStatus(job: ContentJob): JobStatus {
  const pay = paymentStatus(job);
  if (pay === "received") return "paid";
  if (job.stage === "cancelled") return "cancelled";
  if (job.stage === "kiv") return "kiv";
  if (pay === "barter") return "barter";
  if (isAwaitingPayout(job)) return "owed";
  return job.stage === "done" ? "no-fee" : "open";
}

export type JobSort = { key: "name" | "date" | "fee"; desc: boolean };

export function listJobs(
  jobs: ContentJob[],
  filter: { query: string; status: JobStatus | "all" },
  sort: JobSort
): ContentJob[] {
  const q = filter.query.trim().toLowerCase();
  const compare = (a: ContentJob, b: ContentJob) => {
    if (sort.key === "fee") return (a.fee ?? -1) - (b.fee ?? -1);
    if (sort.key === "date") return listDate(a).localeCompare(listDate(b));
    return a.name.localeCompare(b.name);
  };
  return jobs
    .filter((j) => filter.status === "all" || jobStatus(j) === filter.status)
    .filter((j) => !q || [j.name, j.brand, j.notes].some((t) => t.toLowerCase().includes(q)))
    .sort((a, b) => (sort.desc ? -1 : 1) * compare(a, b) || a.name.localeCompare(b.name));
}

/** The date the list shows and sorts by: the next deadline, else the job's own date. */
export function listDate(job: ContentJob): string {
  return nextDue(job)?.date ?? jobDate(job);
}

/** Jobs grouped by posting month (YYYY-MM, or "" when no date), keeping their order. */
export function groupByPostingMonth(jobs: ContentJob[]): { ym: string; jobs: ContentJob[] }[] {
  const groups: { ym: string; jobs: ContentJob[] }[] = [];
  for (const job of jobs) {
    const ym = job.postingOn?.slice(0, 7) ?? "";
    const last = groups[groups.length - 1];
    if (last?.ym === ym) last.jobs.push(job);
    else groups.push({ ym, jobs: [job] });
  }
  return groups;
}

export function fmtMoney(amount: number, currency: string): string {
  return currency === "SGD" ? fmt2(amount) : `${currency} ${fmt2(amount).replace("$", "")}`;
}

/** Fees are never added across currencies: "$250.00 + USD 180.00". */
export function fmtFeeTotal(jobs: ContentJob[]): string {
  const totals = new Map<string, number>();
  for (const j of jobs) {
    if (j.fee) totals.set(j.currency, (totals.get(j.currency) ?? 0) + j.fee);
  }
  if (!totals.size) return fmt2(0);
  return [...totals]
    .sort(([a], [b]) => (a === "SGD" ? -1 : b === "SGD" ? 1 : a.localeCompare(b)))
    .map(([currency, amount]) => fmtMoney(amount, currency))
    .join(" + ");
}

/** What the selected jobs should pay in SGD; null when one is in another currency or has no fee. */
export function expectedSgd(jobs: ContentJob[]): number | null {
  if (jobs.some((j) => j.currency !== "SGD" || j.fee === null)) return null;
  return Math.round(jobs.reduce((s, j) => s + (j.fee ?? 0), 0) * 100) / 100;
}

/** The user's own content income category, matched by name. */
export function findContentIncomeCategory<T extends { name: string }>(categories: T[]): T | undefined {
  return categories.find((c) => /content/i.test(c.name));
}
