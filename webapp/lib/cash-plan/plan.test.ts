import { describe, expect, it } from "vitest";
import { estimatedDues, issuedDues, listPaydays, nextPaydayYm } from "./card-dues";
import {
  defaultCashPlan,
  normalizeCashPlan,
  parseLine,
  planTotals,
  startNextMonth,
  withCardBills,
  type CashLine,
  type CashPlan,
} from "./plan";

const parse = (rows: string[], out: boolean): CashLine[] => rows.map((r) => parseLine(r, out)!);

function sample(): CashPlan {
  return {
    ym: "2026-12",
    now: {
      start: 5000,
      lines: parse(["-2000", "+20.5 int", "150 claim"], false),
      bills: parse(["dbs 1500.25", "gxs 30"], true),
      late: parse(["telco 800", "1200.5 uob"], true),
    },
    next: {
      start: 5200,
      lines: parse(["2000 home", "600", "1000 BT"], true),
      bills: parse(["400 insurance", "tax 60.45"], true),
      late: [],
    },
    withBt: [],
  };
}

describe("cash plan totals", () => {
  it("carries the after-payday shortfall into next month", () => {
    const t = planTotals(sample());
    expect(t.now).toEqual({ available: 3170.5, afterBills: 1640.25, left: -360.25 });
    expect(t.next).toEqual({ available: 1239.75, afterBills: 779.3, left: 779.3 });
  });

  it("carries a surplus too, and skips unticked lines", () => {
    const p = sample();
    p.now.late[1]!.on = false;
    const t = planTotals(p);
    expect(t.now.left).toBe(840.25);
    expect(t.next.left).toBe(1979.8);
  });
});

describe("parseLine", () => {
  it.each([
    ["+12.5 interest", false, "interest", 12.5, false],
    ["-700", false, "", 700, true],
    ["phone 80.50", true, "phone", 80.5, true],
    ["$1,234.50 card", true, "card", 1234.5, true],
    ["card ~400", true, "card", 400, true],
    ["claim +50", true, "claim", 50, false],
    ["my long name 45.6", true, "my long name", 45.6, true],
    ["365 card 20", false, "card 20", 365, false],
  ])("%s", (text, defaultOut, label, amount, out) => {
    expect(parseLine(text, defaultOut)).toMatchObject({ label, amount, out, on: true });
  });

  it("rejects text without an amount", () => {
    for (const t of ["", "dinner", "0 nothing"]) expect(parseLine(t, true)).toBeNull();
  });
});

describe("startNextMonth", () => {
  it("keeps the forecast, moves late bills in and repeats commitments", () => {
    const p = sample();
    const rolled = startNextMonth(p);
    expect(rolled.ym).toBe("2027-01");
    expect(planTotals(rolled).now.left).toBe(planTotals(p).next.left);
    expect(rolled.now.bills.map((l) => l.label)).toEqual(["telco", "uob", "insurance", "tax"]);
    expect(rolled.next.lines.map((l) => l.amount)).toEqual([2000, 600, 1000]);
    expect(rolled.next.bills).toEqual([]);
  });

  it("keeps the forecast when even the new pay doesn't cover the shortfall", () => {
    const p = sample();
    p.now.start = 0;
    p.next.start = 100;
    expect(planTotals(startNextMonth(p)).now.left).toBe(planTotals(p).next.left);
  });
});

describe("card bills", () => {
  it("places bills by payday and replaces only its own lines", () => {
    const [payday, following] = listPaydays("2026-12", 25);
    expect([payday, following]).toEqual(["2026-12-25", "2027-01-25"]);
    const cards = {
      issued: [
        { cardKey: "a", card: "a", bt: 0, label: "A", amount: 10, due: "2026-12-24" },
        { cardKey: "b", card: "b", bt: 0, label: "B", amount: 20, due: "2026-12-28" },
      ],
      estimated: [
        { cardKey: "c", card: "c", bt: 0, label: "C", amount: 30, due: "2027-01-24" },
        { cardKey: "d", card: "d", bt: 0, label: "D", amount: 40, due: "2027-01-28" },
      ],
    };
    const once = withCardBills(sample(), cards, payday, following);
    once.now.late.find((l) => l.cardKey === "b")!.on = false;
    const p = withCardBills(once, cards, payday, following);
    expect(p.now.bills.map((l) => l.label)).toEqual(["dbs", "gxs", "A"]);
    expect(p.now.late.map((l) => [l.label, l.on])).toEqual([["telco", true], ["uob", true], ["B", false]]);
    expect(p.next.bills.map((l) => l.label)).toEqual(["insurance", "tax", "C"]);
  });

  it("moves to next month's payday from payday itself, and clamps short months", () => {
    expect(nextPaydayYm("2026-12-24", 25)).toBe("2026-12");
    expect(nextPaydayYm("2026-12-25", 25)).toBe("2027-01");
    expect(listPaydays("2027-02", 31)).toEqual(["2027-02-28", "2027-03-31"]);
  });

  it("uses what is still owed on the keyed-in statement, less a balance transfer", () => {
    const statement = {
      id: "s", creditCardKey: "k", cardName: "K", statementCloseDate: "2026-11-28",
      paymentDueDate: "2026-12-20", outstandingBalance: 300.5, balanceTransferPortion: 100,
    };
    expect(issuedDues([statement])).toEqual([
      { card: "k", bt: 100, cardKey: "statement:k:2026-11-28", label: "K · due 20 Dec", amount: 200.5, due: "2026-12-20" },
    ]);
  });

  it("leaves the balance transfer out unless that card counts it", () => {
    const cards = {
      issued: [{ cardKey: "s", card: "k", label: "K", amount: 0, bt: 500, due: "2026-12-20" }],
      estimated: [{ cardKey: "c", card: "k", label: "K", amount: 40, bt: 60, due: "2027-01-20" }],
    };
    const amounts = (withBt: string[]) => {
      const p = withCardBills({ ...sample(), withBt }, cards, ...listPaydays("2026-12", 25));
      return [p.now.bills.at(-1)!.amount, p.next.bills.at(-1)!.amount];
    };
    expect(amounts([])).toEqual([0, 40]);
    expect(amounts(["k"])).toEqual([500, 100]);
  });

  it("does not count unrecorded card payments twice after starting the next month", () => {
    const cards = {
      issued: [
        { cardKey: "a", card: "a", bt: 0, label: "A", amount: 10, due: "2026-12-24" },
        { cardKey: "b", card: "b", bt: 0, label: "B", amount: 20, due: "2026-12-28" },
      ],
      estimated: [{ cardKey: "c", card: "c", bt: 0, label: "C", amount: 30, due: "2027-01-24" }],
    };
    const before = withCardBills(sample(), cards, ...listPaydays("2026-12", 25));
    const after = withCardBills(startNextMonth(before), cards, ...listPaydays("2027-01", 25));
    expect(planTotals(after).now.left).toBe(planTotals(before).next.left);
    // Once A's payment is recorded it leaves the list without moving the total.
    const paid = withCardBills(after, { ...cards, issued: cards.issued.slice(1) }, ...listPaydays("2027-01", 25));
    expect(planTotals(paid).now.left).toBe(planTotals(before).next.left);
  });

  it("estimates from new spend only, leaving out the balance carried forward", () => {
    const cycle = {
      creditCardId: "1", creditCardKey: "k", cardName: "K", statementCloseDate: "2026-12-28",
      cycleStartDate: "", cycleEndDate: "", carriedForward: 500, newSpend: 40, interestEstimate: 0,
      estimatedTotal: 540, daysLeftInCycle: 5,
    };
    expect(estimatedDues([cycle], [{ id: "k", paymentDueDay: 24 }])).toEqual([
      { card: "k", bt: 0, cardKey: "cycle:k:2026-12-28", label: "K · spent so far", amount: 40, due: "2027-01-24" },
    ]);
  });
});

describe("normalizeCashPlan", () => {
  it("round-trips a saved plan and rejects junk", () => {
    const p = sample();
    expect(normalizeCashPlan(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(normalizeCashPlan(null)).toBeNull();
    expect(normalizeCashPlan({ ym: "nope" })).toBeNull();
    expect(normalizeCashPlan({ ym: "2026-12", now: { lines: [null, 3] } })).toEqual(defaultCashPlan("2026-12", 0));
  });
});
