import { describe, expect, it } from "vitest";
import { commissionSeries, commissionStatus, sumCommission, weekStartOf } from "@/lib/content/commission";
import type { CommissionWeek } from "@/lib/content/types";

const week = (weekStart: string, amount: number, over: Partial<CommissionWeek> = {}): CommissionWeek => ({
  id: weekStart, weekStart, amount, receivedOn: null, createdDeposit: false,
  savingsTransactionId: null, note: "", ...over,
});

describe("commission", () => {
  it("adds up without float drift", () => {
    expect(sumCommission([week("2026-12-07", 27.43), week("2026-11-30", 0.1), week("2026-11-23", 0.2)])).toBe(27.73);
  });
  it("finds the Monday, Sundays included", () => {
    expect(weekStartOf("2026-12-13")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-07")).toBe("2026-12-07");
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28");
  });
  it("tells paid with and without a deposit apart", () => {
    expect(commissionStatus(week("2026-12-07", 1))).toBe("pending");
    expect(commissionStatus(week("2026-12-07", 1, { receivedOn: "2026-12-23" }))).toBe("unlinked");
    expect(commissionStatus(week("2026-12-07", 1, { receivedOn: "2026-12-23", savingsTransactionId: "t" }))).toBe("paid");
  });
  it("fills empty weeks and months and keeps the latest ones", () => {
    const weeks = [week("2026-10-26", 5), week("2026-11-30", 2), week("2026-11-16", 3)];
    expect(commissionSeries(weeks, "week", "2026-12-08", 99).map((p) => [p.key, p.total])).toEqual([
      ["2026-10-26", 5], ["2026-11-02", 0], ["2026-11-09", 0], ["2026-11-16", 3],
      ["2026-11-23", 0], ["2026-11-30", 2], ["2026-12-07", 0],
    ]);
    expect(commissionSeries(weeks, "month", "2026-12-08", 2).map((p) => [p.key, p.total])).toEqual([["2026-11", 5], ["2026-12", 0]]);
    expect(commissionSeries([], "week", "2026-12-08", 9)).toEqual([]);
  });
});
