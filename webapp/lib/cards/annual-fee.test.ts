import { describe, expect, it } from "vitest";
import {
  annualFeeEvents,
  dueReminder,
  feeCycles,
  feeDates,
  parseFeeResult,
  parseFeeSettings,
  type FeeCard,
  type FeeRecord,
} from "@/lib/cards/annual-fee";

const card = (o: Partial<FeeCard> = {}): FeeCard => ({
  id: "c1",
  name: "Card",
  hidden: false,
  statementDay: 13,
  annualFee: 196.2,
  approvedOn: "2025-06-15",
  estimated: false,
  catalogFee: null,
  waiverNote: null,
  records: [],
  ...o,
});
const record = (o: Partial<FeeRecord>): FeeRecord => ({
  cycleNo: 1,
  status: null,
  amount: null,
  waiverMethod: null,
  note: "",
  headsUpSentAt: null,
  checkSentAt: null,
  ...o,
});

describe("feeDates", () => {
  it("puts the check 2 days after the statement the fee lands on", () => {
    expect(feeDates("2025-06-15", 13, 2)).toEqual({
      cycleNo: 2,
      dueOn: "2027-06-15",
      headsUpOn: "2027-05-16",
      checkOn: "2027-07-15",
    });
    expect(feeDates("2026-01-02", 13, 1)).toMatchObject({ dueOn: "2027-01-02", checkOn: "2027-01-15" });
  });
  it("handles a leap-day approval", () => {
    expect(feeDates("2024-02-29", 13, 1).dueOn).toBe("2025-02-28");
    expect(feeDates("2024-02-29", 13, 4).dueOn).toBe("2028-02-29");
  });
});

describe("feeCycles", () => {
  it("moves through upcoming, due soon, check, then not recorded", () => {
    const at = (today: string) => feeCycles(card(), today).current;
    expect(at("2026-05-15")).toMatchObject({ cycleNo: 1, phase: "upcoming" });
    expect(at("2026-05-16")).toMatchObject({ cycleNo: 1, phase: "due_soon" });
    expect(at("2026-07-15")).toMatchObject({ cycleNo: 1, phase: "check" });
    expect(at("2026-08-29")).toMatchObject({ cycleNo: 1, phase: "check" });
    expect(at("2026-08-30")).toMatchObject({ cycleNo: 2, phase: "upcoming" });
    expect(feeCycles(card(), "2026-08-30").past).toMatchObject([{ cycleNo: 1, phase: "not_recorded" }]);
  });
  it("moves to the next year once a result is recorded, even early", () => {
    const { current, past } = feeCycles(card({ records: [record({ status: "waived" })] }), "2026-06-01");
    expect(current).toMatchObject({ cycleNo: 2, phase: "upcoming" });
    expect(past).toMatchObject([{ cycleNo: 1, phase: "waived" }]);
  });
  it("stops for good once cancelled, even if an earlier year has no result", () => {
    const c = card({ records: [record({ cycleNo: 2, status: "cancelled" })] });
    expect(feeCycles(c, "2026-07-20").current).toBeNull();
    expect(feeCycles(c, "2040-01-01").current).toBeNull();
  });
  it("lists only the latest unrecorded year of an old card", () => {
    expect(feeCycles(card({ approvedOn: "2010-06-15" }), "2026-12-29").past).toHaveLength(1);
  });
  it("tracks nothing without a fee or a date", () => {
    for (const o of [{ annualFee: 0 }, { annualFee: null }, { approvedOn: null }]) {
      expect(feeCycles(card(o), "2026-06-15")).toEqual({ current: null, past: [] });
    }
  });
});

describe("dueReminder", () => {
  const kind = (c: FeeCard, today: string) => dueReminder(c, today)?.kind ?? null;
  it("sends each reminder once, and catches up after a missed day", () => {
    expect(kind(card(), "2026-05-15")).toBeNull();
    expect(kind(card(), "2026-05-20")).toBe("heads_up");
    const sent = card({ records: [record({ headsUpSentAt: "2026-05-16T01:00:00Z" })] });
    expect(kind(sent, "2026-05-20")).toBeNull();
    expect(kind(sent, "2026-07-15")).toBe("check");
  });
  it("sends again when the date is corrected to later than the last reminder", () => {
    const sent = card({ approvedOn: "2025-08-15", records: [record({ headsUpSentAt: "2026-05-16T01:00:00Z" })] });
    expect(kind(sent, "2026-07-16")).toBe("heads_up");
  });
  it("reads the sent time in Singapore time", () => {
    // 00:30 SGT on 16 May is still 15 May in UTC.
    const sent = card({ records: [record({ headsUpSentAt: "2026-05-15T16:30:00Z" })] });
    expect(kind(sent, "2026-05-16")).toBeNull();
  });
  it("is quiet for a recorded or long-past fee", () => {
    expect(kind(card({ records: [record({ status: "paid" })] }), "2026-07-15")).toBeNull();
    expect(kind(card(), "2026-12-29")).toBeNull();
  });
});

describe("annualFeeEvents", () => {
  it("shows the fee on its anniversary only, unless waived or cancelled", () => {
    expect(annualFeeEvents([card({ estimated: true })], "2027-06")).toEqual([
      { day: 15, type: "annual_fee", label: "Card — annual fee (estimated date)", amount: 196.2 },
    ]);
    expect(annualFeeEvents([card()], "2027-07")).toEqual([]);
    expect(annualFeeEvents([card()], "2025-06")).toEqual([]);
    expect(annualFeeEvents([card({ records: [record({ cycleNo: 2, status: "waived" })] })], "2027-06")).toEqual([]);
    expect(annualFeeEvents([card({ records: [record({ status: "cancelled" })] })], "2027-06")).toEqual([]);
  });
});

describe("request checks", () => {
  const today = "2026-12-29";
  it("accepts a fee with a date, or no fee without one", () => {
    expect(parseFeeSettings({ annualFee: 196.2, approvedOn: "2025-06-15", estimated: true }, today)).toEqual({
      annualFee: 196.2,
      approvedOn: "2025-06-15",
      estimated: true,
    });
    expect(parseFeeSettings({ annualFee: 0, approvedOn: "" }, today)).toMatchObject({ annualFee: 0, approvedOn: null });
  });
  it.each([
    { annualFee: -1 },
    { annualFee: "196" },
    { annualFee: 196.2 },
    { annualFee: 196.2, approvedOn: "2025-02-30" },
    { annualFee: 196.2, approvedOn: "2026-12-30" },
    { annualFee: 196.2, approvedOn: "0001-01-01" },
  ])("refuses settings %j", (body) => {
    expect(parseFeeSettings(body, today)).toHaveProperty("error");
  });
  it("keeps only the fields that go with the result", () => {
    expect(parseFeeResult({ cycleNo: 1, status: "paid", amount: 98.1, waiverMethod: "points" })).toMatchObject({
      amount: 98.1,
      waiverMethod: null,
    });
    expect(parseFeeResult({ cycleNo: 1, status: null, note: "x" })).toMatchObject({ status: null, note: "" });
  });
  it.each([null, {}, { cycleNo: 0, status: "paid" }, { cycleNo: 1, status: "toString" }, { cycleNo: 1, status: "paid" }])(
    "refuses result %j",
    (body) => expect(parseFeeResult(body)).toHaveProperty("error")
  );
});
