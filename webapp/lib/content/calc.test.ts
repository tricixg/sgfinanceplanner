import { describe, expect, it } from "vitest";
import {
  expectedSgd,
  fmtFeeTotal,
  groupByPostingMonth,
  isAwaitingPayout,
  isOverdue,
  jobsForView,
  nextDue,
  paymentStatus,
  receivedTotal,
} from "@/lib/content/calc";
import type { ContentJob, ContentPayout } from "@/lib/content/types";

const job = (over: Partial<ContentJob> = {}): ContentJob => ({
  id: over.name ?? "j",
  name: "j",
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
    expect(receivedTotal([j], [])).toBe(0);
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
  const names = (v: Parameters<typeof jobsForView>[1]) => jobsForView(jobs, v).map((j) => j.name);
  it("splits jobs the way the Notion page did, undated last", () => {
    expect(names("todo")).toEqual(["soon", "undated"]);
    expect(names("payout")).toEqual(["owed"]);
    expect(names("done")).toEqual(["paid", "dropped", "owed"]);
    expect(names("kiv")).toEqual(["kiv"]);
    expect(groupByPostingMonth(jobsForView(jobs, "timeline")).map((g) => g.ym)).toEqual(["2026-12", ""]);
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
  it("counts a payout once, whatever its jobs' fees, and filters by year", () => {
    const jobs = [
      job({ stage: "done", payoutId: "p", received: true }),
      job({ stage: "done", payoutId: "p", fee: 150 }),
      job({ stage: "done", received: true, fee: 40, postingOn: "2024-03-01" }),
    ];
    expect(receivedTotal(jobs, [payout()])).toBe(290);
    expect(receivedTotal(jobs, [payout()], "2026")).toBe(250);
    expect(receivedTotal(jobs, [payout()], "2024")).toBe(40);
  });
});
