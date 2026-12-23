import { describe, expect, it } from "vitest";
import {
  isIsoDate,
  parseDateRangeFilter,
  savingsOccurredAtLowerBound,
  savingsOccurredAtUpperBoundExclusive,
} from "@/lib/transactions/date-range";

describe("parseDateRangeFilter", () => {
  it("accepts empty range", () => {
    expect(parseDateRangeFilter()).toEqual({});
    expect(parseDateRangeFilter("", "")).toEqual({});
  });

  it("accepts from-only and to-only", () => {
    expect(parseDateRangeFilter("2025-01-01", "")).toEqual({ dateFrom: "2025-01-01" });
    expect(parseDateRangeFilter("", "2025-12-31")).toEqual({ dateTo: "2025-12-31" });
  });

  it("rejects invalid and inverted ranges", () => {
    expect(parseDateRangeFilter("2025-13-01")).toEqual({
      error: "dateFrom must be YYYY-MM-DD",
    });
    expect(parseDateRangeFilter("2025-06-10", "2025-06-01")).toEqual({
      error: "dateFrom must be on or before dateTo",
    });
  });
});

describe("savings occurred_at bounds", () => {
  it("maps inclusive Singapore calendar days to timestamptz bounds", () => {
    expect(isIsoDate("2025-05-10")).toBe(true);
    expect(savingsOccurredAtLowerBound("2025-05-10")).toBe("2025-05-10T00:00:00+08:00");
    expect(savingsOccurredAtUpperBoundExclusive("2025-05-10")).toBe(
      "2025-05-11T00:00:00+08:00"
    );
    // Month and year ends roll over correctly.
    expect(savingsOccurredAtUpperBoundExclusive("2025-12-31")).toBe("2026-01-01T00:00:00+08:00");
    expect(savingsOccurredAtUpperBoundExclusive("2024-02-29")).toBe("2024-03-01T00:00:00+08:00");
  });

  // FIN-04: the bounds used to be UTC midnight, so a deposit at 07:00 SGT on
  // 1 August (23:00 UTC on 31 July) fell outside a 1 August filter.
  it.each([
    ["2026-07-31T15:59:59Z", false], // 23:59:59 SGT on 31 Jul
    ["2026-07-31T16:00:00Z", true], // 00:00 SGT on 1 Aug
    ["2026-07-31T23:59:00Z", true], // 07:59 SGT on 1 Aug
    ["2026-08-01T00:00:00Z", true], // 08:00 SGT on 1 Aug
    ["2026-08-01T15:59:59Z", true], // 23:59:59 SGT on 1 Aug
    ["2026-08-01T16:00:00Z", false], // 00:00 SGT on 2 Aug
  ])("an instant at %s is within 1 Aug SGT: %s", (instant, inside) => {
    const t = new Date(instant).getTime();
    const from = new Date(savingsOccurredAtLowerBound("2026-08-01")).getTime();
    const to = new Date(savingsOccurredAtUpperBoundExclusive("2026-08-01")).getTime();
    expect(t >= from && t < to).toBe(inside);
  });
});
