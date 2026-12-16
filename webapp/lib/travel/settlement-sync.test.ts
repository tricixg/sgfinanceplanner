import { describe, expect, it } from "vitest";
import { parseSettlementNote, sgtYmdOfIso } from "@/lib/travel/settlement-sync";
import {
  travelCompanionRepaymentNote,
  travelReimbursementDepositNote,
  travelShareReimbursementNote,
} from "@/lib/travel/settlement-ledger";

describe("parseSettlementNote", () => {
  it("reads a lump deposit note", () => {
    expect(parseSettlementNote(travelReimbursementDepositNote("Perth"))).toEqual({
      tripName: "Perth",
      companionName: null,
      direction: "received",
    });
  });

  it("reads a per-expense share deposit note", () => {
    const note = travelShareReimbursementNote("Perth", "Amy", {
      subCategory: "Flight",
      spentAt: "2026-11-24",
    });
    expect(parseSettlementNote(note)).toEqual({
      tripName: "Perth",
      companionName: "Amy",
      direction: "received",
    });
  });

  it("reads a repayment expense note", () => {
    expect(parseSettlementNote(travelCompanionRepaymentNote("Japan 2026", "Ben"))).toEqual({
      tripName: "Japan 2026",
      companionName: "Ben",
      direction: "paid",
    });
  });

  it("ignores other notes", () => {
    expect(parseSettlementNote("Perth - Flight")).toBeNull();
    expect(parseSettlementNote("salary")).toBeNull();
  });
});

describe("sgtYmdOfIso", () => {
  it("uses the Singapore calendar date", () => {
    expect(sgtYmdOfIso("2026-12-16T17:14:15Z")).toBe("2026-12-17");
    expect(sgtYmdOfIso("2026-12-17T12:00:00+08:00")).toBe("2026-12-17");
  });
});
