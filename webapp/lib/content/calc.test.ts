import { describe, expect, it } from "vitest";
import {
  boardLanes,
  expectedSgd,
  fmtFeeTotal,
  groupByPostingMonth,
  isAwaitingPayout,
  isOverdue,
  jobStatus,
  jobsToDo,
  listJobs,
  nextDue,
  paymentStatus,
  paidOn,
  timelineJobs,
} from "@/lib/content/calc";
import type { ContentJob, ContentPayout } from "@/lib/content/types";

const job = (over: Partial<ContentJob> = {}): ContentJob => ({
  id: over.name ?? "j",
  name: "j",
  brand: "",
  stage: "todo",
  platforms: [],
  payType: "paid",
  fee: 100,
  currency: "SGD",
  received: false,
  payoutId: null,
  filmingOn: null,
  submissionOn: null,
  postingOn: null,
  insightsOn: null,
  paymentOn: null,
  notes: "",
  createdOn: "2026-01-01",
  videos: [],
  ...over,
});
const payout = (over: Partial<ContentPayout> = {}): ContentPayout => ({
  id: "p",
  receivedOn: "2026-12-23",
  amount: 250,
  createdDeposit: false,
  savingsTransactionId: "t",
  note: "",
  ...over,
});

describe("paymentStatus", () => {
  it("covers barter, no fee, pending, received by hand and received by payout", () => {
    expect(paymentStatus(job({ payType: "barter", received: true }))).toBe("barter");
    expect(paymentStatus(job({ fee: null }))).toBe("no-fee");
    expect(paymentStatus(job())).toBe("pending");
    expect(paymentStatus(job({ received: true }))).toBe("received");
    expect(paymentStatus(job({ payoutId: "p" }))).toBe("received");
  });
  it("never treats a cancelled job marked as paid as earnings", () => {
    const j = job({ stage: "cancelled", received: true });
    expect(paymentStatus(j)).toBe("cancelled");
    expect(jobStatus(j)).toBe("cancelled");
  });
});

describe("deadlines", () => {
  it("moves on as the stage passes each date", () => {
    const dates = { filmingOn: "2026-12-01", submissionOn: "2026-12-05", postingOn: "2026-12-10", insightsOn: "2026-12-20" };
    expect(nextDue(job(dates))).toEqual({ kind: "Film", date: "2026-12-01" });
    expect(nextDue(job({ ...dates, stage: "filmed" }))?.kind).toBe("Submit");
    expect(nextDue(job({ ...dates, stage: "edited" }))?.kind).toBe("Post");
    expect(nextDue(job({ ...dates, stage: "posted" }))?.kind).toBe("Insights");
    for (const stage of ["done", "cancelled", "kiv"] as const) expect(nextDue(job({ ...dates, stage }))).toBeNull();
  });
  it("is overdue the day after, not on the day", () => {
    const j = job({ postingOn: "2026-12-10" });
    expect(isOverdue(j, "2026-12-10")).toBe(false);
    expect(isOverdue(j, "2026-12-11")).toBe(true);
  });
});

describe("views", () => {
  const jobs = [
    job({ name: "undated" }),
    job({ name: "soon", postingOn: "2026-12-28" }),
    job({ name: "kiv", stage: "kiv" }),
    job({ name: "owed", stage: "done", paymentOn: "2026-12-28" }),
    job({ name: "paid", stage: "done", received: true, postingOn: "2026-06-01" }),
    job({ name: "dropped", stage: "cancelled" }),
  ];
  const names = (list: ContentJob[]) => list.map((j) => j.name);
  it("puts each job in one lane, undated last, newest finished first", () => {
    const more = [
      ...jobs,
      job({ name: "cut", stage: "edited" }),
      job({ name: "gift", stage: "posted", payType: "barter" }),
      job({ name: "by payout", stage: "done", payoutId: "p", postingOn: "2026-01-01" }),
      job({ name: "old", stage: "done", received: true, postingOn: "2024-01-01" }),
    ];
    const lanes = boardLanes(more, [payout()], 2);
    expect(lanes.map((l) => [l.id, names(l.jobs)])).toEqual([
      ["todo", ["soon", "undated"]],
      ["made", ["cut"]],
      ["owed", ["owed"]],
      ["finished", ["gift", "by payout", "paid"]],
    ]);
  });
  it("keeps jobs that only wait for money out of the to-do list", () => {
    expect(names(jobsToDo([...jobs, job({ name: "up", stage: "posted" })]))).toEqual(["soon", "undated"]);
    expect(groupByPostingMonth(timelineJobs(jobs)).map((g) => g.ym)).toEqual(["2026-12", ""]);
  });
  it("gives every job one status", () => {
    expect(jobs.map(jobStatus)).toEqual(["open", "open", "kiv", "owed", "paid", "cancelled"]);
    expect(jobStatus(job({ payType: "barter", stage: "done" }))).toBe("barter");
    expect(jobStatus(job({ stage: "done", fee: null }))).toBe("no-fee");
  });
  it("searches name and brand, filters by status and sorts both ways", () => {
    const list = [job({ name: "a", brand: "Tea Co", fee: 5 }), job({ name: "b", fee: null }), job({ name: "tea", fee: 9, stage: "kiv" })];
    expect(names(listJobs(list, { query: " TEA ", status: "all" }, { key: "name", desc: false }))).toEqual(["a", "tea"]);
    expect(names(listJobs(list, { query: "", status: "open" }, { key: "name", desc: true }))).toEqual(["b", "a"]);
    expect(names(listJobs(list, { query: "", status: "all" }, { key: "fee", desc: true }))).toEqual(["tea", "a", "b"]);
  });
  it("dates a paid job by its payout, else its payment date", () => {
    expect(paidOn(job({ payoutId: "p", paymentOn: "2026-01-01" }), [payout()])).toBe("2026-12-23");
    expect(paidOn(job({ received: true, paymentOn: "2026-01-01" }), [])).toBe("2026-01-01");
    expect(paidOn(job({ paymentOn: "2026-01-01" }), [])).toBeNull();
  });
  it("does not ask for payment before the work is posted", () => {
    expect(isAwaitingPayout(job())).toBe(false);
    expect(isAwaitingPayout(job({ stage: "posted" }))).toBe(true);
  });
});

describe("totals", () => {
  it("never adds currencies together", () => {
    const usd = job({ fee: 180, currency: "USD" });
    expect(fmtFeeTotal([usd, job({ fee: 50 })])).toBe("$50.00 + USD 180.00");
    expect(expectedSgd([usd, job()])).toBeNull();
    expect(expectedSgd([job({ fee: 100 }), job({ fee: 150 })])).toBe(250);
  });
});
