import { describe, expect, it } from "vitest";
import { earningsByBrand, earningsSeries, earningsYears, listEarnings, sumEarnings } from "@/lib/content/earnings";
import type { CommissionWeek, ContentJob, ContentPayout } from "@/lib/content/types";

const job = (name: string, over: Partial<ContentJob> = {}): ContentJob => ({
  id: name, name, brand: "", stage: "done", platforms: [], payType: "paid", fee: 100, currency: "SGD",
  received: false, payoutId: null, filmingOn: null, submissionOn: null, postingOn: null, insightsOn: null,
  paymentOn: null, notes: "", createdOn: "2026-01-01", videos: [], ...over,
});
const payout = (id: string, receivedOn: string, amount: number): ContentPayout => ({
  id, receivedOn, amount, createdDeposit: false, savingsTransactionId: null, note: "",
});
const week = (weekStart: string, amount: number, receivedOn: string | null): CommissionWeek => ({
  id: weekStart, weekStart, amount, receivedOn, createdDeposit: false, savingsTransactionId: null, note: "",
});

describe("earnings", () => {
  it("counts a payout once whatever its jobs' fees, and never unpaid, cancelled, barter or foreign ones", () => {
    const list = listEarnings(
      [
        job("a", { payoutId: "p", received: true }),
        job("b", { payoutId: "p", fee: 150 }),
        job("hand", { received: true, fee: 40, postingOn: "2024-03-01" }),
        job("dated", { received: true, fee: 5, postingOn: "2024-03-01", paymentOn: "2025-01-02" }),
        job("owed"),
        job("dropped", { stage: "cancelled", received: true }),
        job("swap", { payType: "barter", received: true }),
        job("usd", { currency: "USD", received: true }),
      ],
      [payout("p", "2026-12-23", 251)],
      [week("2026-12-07", 0.1, "2026-12-23"), week("2026-11-30", 0.2, "2026-12-17"), week("2026-12-14", 9, null)]
    );
    expect(sumEarnings(list)).toBe(296.3);
    expect(list.map((e) => [e.job?.name ?? e.source, e.amount])).toEqual([
      ["a", 100.4], ["b", 150.6], ["hand", 40], ["dated", 5], ["commission", 0.1], ["commission", 0.2],
    ]);
    expect(earningsYears(list, "2027-01-01")).toEqual(["2027", "2026", "2025", "2024"]);
    expect(earningsSeries(list, null, "2026-12-23").map((p) => [p.key, p.jobs, p.commission])).toEqual([
      ["2024", 40, 0], ["2025", 5, 0], ["2026", 251, 0.3],
    ]);
    const months = earningsSeries(list.filter((e) => e.date.startsWith("2026")), "2026", "2026-12-23");
    expect(months).toHaveLength(12);
    expect(months[11]).toEqual({ key: "2026-12", jobs: 251, commission: 0.3 });
  });

  it("splits a payout to the cent, evenly when fees can't be compared", () => {
    const three = ["a", "b", "c"].map((n) => job(n, { payoutId: "p", currency: n === "c" ? "USD" : "SGD" }));
    const list = listEarnings(three, [payout("p", "2026-01-01", 100)], []);
    expect(list.map((e) => e.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(sumEarnings(listEarnings([], [payout("p", "2026-01-01", 100)], []))).toBe(100);
  });

  it("adds up brands ignoring capitals, using the job name when there is no brand", () => {
    const paid = { received: true };
    const list = listEarnings(
      [job("wk1", { ...paid, brand: "Shop" }), job("wk2", { ...paid, brand: "shop" }), job("Tea", { ...paid, fee: 150 })],
      [],
      [week("2026-12-07", 500, "2026-12-23")]
    );
    expect(earningsByBrand(list)).toEqual([{ brand: "Shop", total: 200 }, { brand: "Tea", total: 150 }]);
  });
});
