import { describe, expect, it } from "vitest";
import type { TaxEstimateInput } from "@/lib/tax/estimate";
import {
  clampPlan,
  daysToDeadline,
  EMPTY_SAVER_PLAN,
  runSaver,
  saverLines,
  saverOptionOfLine,
  saverRoom,
  saverVerdict,
  topBand,
} from "@/lib/tax/saver";

/** Gross income with employee CPF as the only other relief besides $1,000 earned income. */
const input = (gross: number, employeeCpf: number, patch: Partial<TaxEstimateInput> = {}): TaxEstimateInput => ({
  yearOfAssessment: 2027,
  categories: [],
  options: {},
  extras: [{ label: "Pay", gross, employeeCpf }],
  employeeCpfRate: 0.2,
  earnedIncomeRelief: 1_000,
  otherDeductions: [],
  rebate: 0,
  ...patch,
});
const plan = (p: Partial<typeof EMPTY_SAVER_PLAN>) => ({ ...EMPTY_SAVER_PLAN, ...p });
const empty = { sa: 0, ma: 0 };

describe("tax saver", () => {
  it("saves at the top band first, then at the band below", () => {
    // 53,000 − 1,000 − 10,000 = 42,000 chargeable: 2,000 at 7%, then 3.5%.
    const r = runSaver(input(53_000, 10_000), plan({ srs: 5_000 }));
    expect(r.before.tax).toBe(690);
    expect(r.saved).toBe(245); // 140 + 105
    expect(r.after.tax).toBe(445);
    expect(topBand(42_000, 2027)).toEqual({ rate: 0.07, room: 2_000, nextRate: 0.035 });
    expect(topBand(20_000, 2027).rate).toBe(0);
    expect(topBand(40_000, 2027).rate).toBe(0.035);
  });

  it("combines options without adding up their stand-alone savings", () => {
    const r = runSaver(input(53_000, 10_000), plan({ srs: 2_000, cpfSelf: 2_000 }));
    expect(r.alone.srs).toBe(140);
    expect(r.alone.cpfSelf).toBe(140);
    expect(r.saved).toBe(210); // 140 + 70
    expect(r.cash).toBe(4_000);
  });

  it("deducts donations at 2.5 times, outside the relief cap", () => {
    expect(saverLines(plan({ donation: 100 }))).toEqual([{ group: "donation", label: "Donations", amount: 250 }]);
    const capped = input(300_000, 20_400, {
      otherDeductions: [{ group: "relief", label: "Other", amount: 70_000 }],
    });
    expect(runSaver(capped, plan({ srs: 10_000 })).saved).toBe(0);
    expect(runSaver(capped, plan({ donation: 1_000 })).saved).toBeGreaterThan(0);
  });

  it("saves nothing when no tax is due, or a rebate already covers it", () => {
    expect(runSaver(input(20_000, 4_000), plan({ srs: 5_000 })).saved).toBe(0);
    expect(runSaver(input(53_000, 10_000, { rebate: 690 }), plan({ srs: 5_000 })).saved).toBe(0);
  });

  it("uses up limits with deductions already entered", () => {
    const room = saverRoom(
      [
        { group: "relief", label: "SRS contributions", amount: 5_300 },
        { group: "relief", label: "CPF cash top-up (family)", amount: 9_000 },
        { group: "relief", label: "NSman relief", amount: 1_500 },
      ],
      2026,
      empty
    );
    expect(room).toEqual({ cpfSelf: 8_000, cpfFamily: 0, srs: 10_000, donation: Infinity });
  });

  it("recognises the lines it creates itself", () => {
    const all = plan({ cpfSelf: 1, cpfFamily: 1, srs: 1, donation: 1 });
    expect(saverLines(all).map(saverOptionOfLine)).toEqual(["cpfSelf", "cpfFamily", "srs", "donation"]);
  });

  it("limits a top-up to yourself by the space in SA and MediSave", () => {
    expect(saverRoom([], 2026, { sa: 220_400, ma: 76_000 }).cpfSelf).toBe(3_000);
    expect(saverRoom([], 2026, { sa: 218_400, ma: 79_000 }).cpfSelf).toBe(2_000);
    expect(saverRoom([], 2026, { sa: 230_000, ma: 80_000 }).cpfSelf).toBe(0);
  });

  it("clamps the plan, rates the saving, and counts days to 31 December", () => {
    const room = saverRoom([], 2026, empty);
    expect(clampPlan(plan({ srs: 99_999, cpfSelf: -5, donation: 9_000 }), room)).toEqual(
      plan({ srs: 15_300, donation: 9_000 })
    );
    expect(saverVerdict(0, 100)).toBe("none");
    expect(saverVerdict(35, 1_000)).toBe("low");
    expect(saverVerdict(70, 1_000)).toBe("good");
    expect(daysToDeadline("2026-12-23", 2026)).toBe(8);
    expect(daysToDeadline("2027-01-01", 2026)).toBe(-1);
  });
});
