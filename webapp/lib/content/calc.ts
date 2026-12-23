import type { ContentJob, ContentPayout, ContentStage } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";

export type ContentView = "todo" | "timeline" | "payout" | "done" | "kiv";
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

/** Latest known date of the job, for sorting finished work. */
function lastDate(job: ContentJob): string {
  return job.postingOn ?? job.submissionOn ?? job.filmingOn ?? job.createdOn;
}

export function jobsForView(jobs: ContentJob[], view: ContentView): ContentJob[] {
  const by = (key: (j: ContentJob) => string) => (a: ContentJob, b: ContentJob) =>
    key(a).localeCompare(key(b)) || a.name.localeCompare(b.name);
  const LAST = "9999";
  switch (view) {
    case "todo":
      return jobs.filter(isOpen).sort(by((j) => nextDue(j)?.date ?? LAST));
    case "timeline":
      return jobs.filter(isOpen).sort(by((j) => j.postingOn ?? LAST));
    case "payout":
      return jobs.filter(isAwaitingPayout).sort(by((j) => j.paymentOn ?? LAST));
    case "done":
      return jobs
        .filter((j) => j.stage === "done" || j.stage === "cancelled")
        .sort((a, b) => lastDate(b).localeCompare(lastDate(a)) || a.name.localeCompare(b.name));
    case "kiv":
      return jobs.filter((j) => j.stage === "kiv").sort(by((j) => j.createdOn));
  }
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

/**
 * Money received in SGD: payouts at what reached the account, plus jobs marked received
 * without a payout at their fee (SGD only). `year` limits it to that calendar year; a job
 * without a payout is dated by its payment date, else its last known date.
 */
export function receivedTotal(jobs: ContentJob[], payouts: ContentPayout[], year?: string): number {
  const inYear = (d: string) => !year || d.startsWith(year);
  const fromPayouts = payouts
    .filter((p) => inYear(p.receivedOn))
    .reduce((s, p) => s + p.amount, 0);
  const fromJobs = jobs
    .filter(
      (j) =>
        !j.payoutId &&
        paymentStatus(j) === "received" &&
        j.currency === "SGD" &&
        inYear(j.paymentOn ?? lastDate(j))
    )
    .reduce((s, j) => s + (j.fee ?? 0), 0);
  return Math.round((fromPayouts + fromJobs) * 100) / 100;
}

/** The user's own content income category, matched by name. */
export function findContentIncomeCategory<T extends { name: string }>(categories: T[]): T | undefined {
  return categories.find((c) => /content/i.test(c.name));
}
