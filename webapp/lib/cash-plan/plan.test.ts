import { describe, expect, it } from "vitest";
import { estimatedDues, issuedDues, listPaydays, startingYm } from "./card-dues";
import {
  defaultCashPlan,
  lineSums,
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
    },
    next: {
      start: 5200,
      lines: parse(["2000 home", "600", "1000 BT"], true),
      bills: parse(["telco 800", "1200.5 uob", "400 insurance", "tax 60.45"], true),
    },
    hidden: [],
  };
}

describe("cash plan totals", () => {
  it("carries what is left into next month", () => {
    const t = planTotals(sample());
    expect(t.now).toEqual({ available: 3170.5, left: 1640.25 });
    expect(t.next).toEqual({ available: 3240.25, left: 779.3 });
  });

  it("carries a shortfall too, and skips unticked lines", () => {
    const p = sample();
    p.now.start = 3000;
    p.next.bills[1]!.on = false;
    const t = planTotals(p);
    expect(t.now.left).toBe(-359.75);
    expect(t.next.left).toBe(-20.2);
  });
});

describe("lineSums", () => {
  it("splits a section into money in, money out and the net, leaving out unticked lines", () => {
    const { lines, bills } = sample().now;
    expect(lineSums(lines)).toEqual({ in: 170.5, out: 2000, net: -1829.5 });
    expect(lineSums(bills)).toEqual({ in: 0, out: 1530.25, net: -1530.25 });
    lines[0]!.on = false;
    expect(lineSums(lines)).toEqual({ in: 170.5, out: 0, net: 170.5 });
    expect(lineSums([])).toEqual({ in: 0, out: 0, net: 0 });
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
  it("keeps the forecast, moves the bills in and repeats commitments", () => {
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
    const [payday, following] = listPaydays("2026-11", 25);
    expect([payday, following]).toEqual(["2026-12-25", "2027-01-25"]);
    const cards = {
      issued: [
        { cardKey: "a", label: "A", amount: 10, due: "2026-12-24" },
        { cardKey: "b", label: "B", amount: 20, due: "2026-12-28" },
      ],
      estimated: [
        { cardKey: "c", label: "C", amount: 30, due: "2027-01-24" },
        { cardKey: "d", label: "D", amount: 40, due: "2027-01-28" },
      ],
    };
    const once = withCardBills(sample(), cards, payday, following);
    once.next.bills.find((l) => l.cardKey === "b")!.on = false;
    const p = withCardBills(once, cards, payday, following);
    expect(p.now.bills.map((l) => l.label)).toEqual(["dbs", "gxs", "A"]);
    expect(p.next.bills.map((l) => [l.label, l.on])).toEqual([
      ["telco", true], ["uob", true], ["insurance", true], ["tax", true], ["B", false], ["C", true],
    ]);
  });

  it("splits at next month's payday, moves on from payday itself, and clamps short months", () => {
    // Paid on the 15th: on 23 Dec the lists are December and January, split at 15 Jan.
    expect(startingYm("2026-12-23", 15)).toBe("2026-12");
    expect(listPaydays("2026-12", 15)).toEqual(["2027-01-15", "2027-02-15"]);
    expect(startingYm("2027-01-14", 15)).toBe("2026-12");
    expect(startingYm("2027-01-15", 15)).toBe("2027-01");
    expect(listPaydays("2027-01", 31)).toEqual(["2027-02-28", "2027-03-31"]);
  });

  it("uses the statement due, or the tracked new spend when the card has a balance transfer", () => {
    const statement = {
      id: "s", creditCardKey: "k", cardName: "K", statementCloseDate: "2026-11-28",
      paymentDueDate: "2026-12-20", outstandingBalance: 5300.5, balanceTransferPortion: 0,
      trackedAmount: 280, amountPaid: 0,
    };
    expect(issuedDues([statement])).toEqual([
      { cardKey: "statement:k:2026-11-28", label: "K · due 20 Dec", amount: 5300.5, due: "2026-12-20" },
    ]);
    const bt = { ...statement, balanceTransferPortion: 4900 };
    expect(issuedDues([bt])[0]!.amount).toBe(280);
    // The transfer itself logged as spend is not new spend; payments come off.
    expect(
      issuedDues([{ ...bt, trackedAmount: 5280, balanceTransferSpend: 5000, amountPaid: 80 }])[0]!.amount
    ).toBe(200);
    expect(issuedDues([{ ...bt, trackedAmount: 0 }])).toEqual([]);
  });

  it("leaves out a balance transfer, and a card with nothing else on it", () => {
    const cycle = {
      creditCardId: "1", creditCardKey: "k", cardName: "K", statementCloseDate: "2026-12-28",
      cycleStartDate: "", cycleEndDate: "", carriedForward: 0, newSpend: 100, interestEstimate: 0,
      estimatedTotal: 100, daysLeftInCycle: 5,
    };
    const card = [{ id: "k", paymentDueDay: 24 }];
    expect(estimatedDues([{ ...cycle, balanceTransferSpend: 60 }], card)[0]!.amount).toBe(40);
    expect(estimatedDues([{ ...cycle, balanceTransferSpend: 100 }], card)).toEqual([]);
  });

  it("keeps a typed-over name or amount, and leaves out a removed card", () => {
    const days = listPaydays("2026-12", 15);
    const card = (cardKey: string, amount: number) => ({ cardKey, label: cardKey, amount, due: "2027-01-05" });
    const p = withCardBills(sample(), { issued: [card("a", 10), card("b", 20), card("c", 30)], estimated: [] }, ...days);
    const [a, b] = p.now.bills.slice(-3);
    Object.assign(a!, { amount: 12, ownAmount: true });
    Object.assign(b!, { label: "mine", ownLabel: true });
    const saved = normalizeCashPlan(JSON.parse(JSON.stringify({ ...p, hidden: ["c"] })))!;
    const after = withCardBills(saved, { issued: [card("a", 11), card("b", 21), card("c", 31)], estimated: [] }, ...days);
    expect(after.now.bills.slice(2).map((l) => [l.label, l.amount, l.cardAmount])).toEqual([
      ["a", 12, 11],
      ["mine", 21, 21],
    ]);
  });

  it("does not count unrecorded card payments twice after starting the next month", () => {
    const cards = {
      issued: [
        { cardKey: "a", label: "A", amount: 10, due: "2026-12-24" },
        { cardKey: "b", label: "B", amount: 20, due: "2026-12-28" },
      ],
      estimated: [{ cardKey: "c", label: "C", amount: 30, due: "2027-01-24" }],
    };
    const before = withCardBills(sample(), cards, ...listPaydays("2026-11", 25));
    const after = withCardBills(startNextMonth(before), cards, ...listPaydays("2026-12", 25));
    expect(planTotals(after).now.left).toBe(planTotals(before).next.left);
    // Once A's payment is recorded it leaves the list without moving the total.
    const paid = withCardBills(after, { ...cards, issued: cards.issued.slice(1) }, ...listPaydays("2026-12", 25));
    expect(planTotals(paid).now.left).toBe(planTotals(before).next.left);
  });

  it("estimates from new spend only, leaving out the balance carried forward", () => {
    const cycle = {
      creditCardId: "1", creditCardKey: "k", cardName: "K", statementCloseDate: "2026-12-28",
      cycleStartDate: "", cycleEndDate: "", carriedForward: 500, newSpend: 40, interestEstimate: 0,
      estimatedTotal: 540, daysLeftInCycle: 5,
    };
    expect(estimatedDues([cycle], [{ id: "k", paymentDueDay: 24 }])).toEqual([
      { cardKey: "cycle:k:2026-12-28", label: "K · spent so far", amount: 40, due: "2027-01-24" },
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
