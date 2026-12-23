import { describe, expect, it } from "vitest";
import {
  compareSgtSortAtDescending,
  isoInstantToSgtSortAt,
  sgtNowInputDateTime,
  sgtNowTimeHms,
  sgtSpentAtToIso,
  sgtTodayYmd,
  sgtYmdDaysAgo,
  sgtDayStartIso,
  sgtNextDayStartIso,
  sgtYmdOfStored,
  sgtYmOfStored,
} from "@/lib/time/sgt";

describe("SGT time helpers", () => {
  it("formats SGT date and datetime-local values", () => {
    const utc = new Date("2026-05-28T16:30:00.000Z"); // 2026-05-29 00:30 in SGT
    expect(sgtTodayYmd(utc)).toBe("2026-05-29");
    expect(sgtNowInputDateTime(utc)).toBe("2026-05-29T00:30");
  });

  it("computes SGT days-ago date", () => {
    const utc = new Date("2026-05-28T16:30:00.000Z"); // 2026-05-29 in SGT
    expect(sgtYmdDaysAgo(29, utc)).toBe("2026-04-30");
  });

  it("returns SGT wall-clock time of day", () => {
    const utc = new Date("2026-05-28T16:30:45.000Z"); // 2026-05-29 00:30:45 SGT
    expect(sgtNowTimeHms(utc)).toBe("00:30:45");
  });

  it("builds ISO from SGT spent date and time", () => {
    expect(sgtSpentAtToIso("2026-05-29", "00:30")).toBe("2026-05-29T00:30:00+08:00");
  });

  it("normalizes UTC ledger occurred_at to SGT sort key", () => {
    expect(isoInstantToSgtSortAt("2025-06-01T15:58:51.679Z")).toBe(
      "2025-06-01T23:58:51+08:00"
    );
  });

  it("sorts reimbursement after expense on the same SGT day", () => {
    const expense = "2025-06-01T20:00:00+08:00";
    const reimbursement = isoInstantToSgtSortAt("2025-06-01T15:58:51.679Z");
    expect(compareSgtSortAtDescending(reimbursement, expense)).toBeLessThan(0);
    expect(compareSgtSortAtDescending(expense, reimbursement)).toBeGreaterThan(0);
  });
});


// FIN-04: income months and tax years are Singapore months, not UTC months.
describe("Singapore month of a stored value", () => {
  it.each([
    // 00:00, 07:59 and 08:00 SGT on 1 Aug 2026, stored in UTC.
    ["2026-07-31T16:00:00Z", "2026-08-01"],
    ["2026-07-31T23:59:00.000Z", "2026-08-01"],
    ["2026-08-01T00:00:00+00:00", "2026-08-01"],
    // One second before midnight SGT stays on 31 Jul.
    ["2026-07-31T15:59:59Z", "2026-07-31"],
    // Already in SGT.
    ["2026-08-01T07:00:00+08:00", "2026-08-01"],
    // A timestamp with no zone is read as UTC, like timestamptz.
    ["2026-07-31T23:00:00", "2026-08-01"],
    // 07:00 SGT on New Year's Day is still the new year.
    ["2026-12-31T23:00:00Z", "2027-01-01"],
    // A bare calendar date is kept as is.
    ["2026-08-01", "2026-08-01"],
  ])("%s is %s in Singapore", (stored, ymd) => {
    expect(sgtYmdOfStored(stored)).toBe(ymd);
    expect(sgtYmOfStored(stored)).toBe(ymd.slice(0, 7));
  });

  it("returns null for values that aren't dates", () => {
    expect(sgtYmdOfStored("")).toBeNull();
    expect(sgtYmdOfStored("not a date")).toBeNull();
    expect(sgtYmOfStored("2026")).toBeNull();
  });

  it("builds Singapore day bounds for timestamptz filters", () => {
    expect(sgtDayStartIso("2027-01-01")).toBe("2027-01-01T00:00:00+08:00");
    expect(sgtNextDayStartIso("2026-12-31")).toBe("2027-01-01T00:00:00+08:00");
    expect(new Date(sgtDayStartIso("2026-08-01")).toISOString()).toBe("2026-07-31T16:00:00.000Z");
    expect(() => sgtDayStartIso("2026-8-1")).toThrow();
  });
});
