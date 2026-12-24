import { describe, expect, it } from "vitest";
import { capCycleBounds, computeCardCaps, type CapCard, type CapSpend } from "@/lib/cards/reward-caps";
import { asksPaymentChannel, effectivePaymentChannel } from "@/lib/expenses/payment-channel";

const card = (catalogId: string | null, statementDay = 12): CapCard => ({
  id: "c", name: "Card", catalogId, statementDay, financialAccountId: "fa",
});
let n = 0;
const spend = (amount: number, channel: CapSpend["channel"], spentAt = "2026-12-20", over: Partial<CapSpend> = {}): CapSpend => ({
  id: `e${++n}`, financialAccountId: "fa", amount, spentAt, note: "", category: "", channel, taggable: true, ...over,
});
const today = "2026-12-23";
const run = (c: CapCard, spends: CapSpend[], on = today) => computeCardCaps([c], spends, on)[0];

describe("capCycleBounds", () => {
  it.each([
    ["2026-12-23", "2026-12-01", "2026-12-31"],
    ["2027-02-28", "2027-02-01", "2027-02-28"],
    ["2028-02-10", "2028-02-01", "2028-02-29"],
  ])("calendar month of %s", (on, cycleStart, cycleEnd) => {
    expect(capCycleBounds("calendar", 12, on)).toEqual({ cycleStart, cycleEnd });
  });
  it.each([
    ["2026-12-23", 12, "2026-12-13", "2027-01-12"],
    ["2026-12-12", 12, "2026-11-13", "2026-12-12"], // statement day still belongs to the closing cycle
    ["2026-12-13", 12, "2026-12-13", "2027-01-12"],
    ["2027-03-01", 31, "2027-03-01", "2027-03-31"],
  ])("statement cycle of %s, day %i", (on, day, cycleStart, cycleEnd) => {
    expect(capCycleBounds("statement", day, on)).toEqual({ cycleStart, cycleEnd });
  });
});

describe("computeCardCaps", () => {
  it("UOB Preferred: separate $600 caps, calendar month only", () => {
    const s = run(card("uob-preferred-visa"), [
      spend(420, "contactless"), spend(650.5, "online"), spend(50, "other"),
      spend(99, "contactless", "2026-11-30"), spend(99, "contactless", "2027-01-01"),
      spend(99, "contactless", today, { financialAccountId: "another" }),
    ]);
    expect(s.buckets.map((b) => [b.id, b.spent, b.cap, b.remaining])).toEqual([
      ["contactless", 420, 600, 180],
      ["online", 650.5, 600, 0],
    ]);
    expect(s).toMatchObject({ daysLeft: 9, minSpend: null, untagged: [] });
  });

  it("DBS Woman's World: online only", () => {
    const s = run(card("dbs-ww-mastercard"), [spend(310, "online"), spend(80, "contactless")]);
    expect(s.buckets).toMatchObject([{ id: "online", spent: 310, cap: 1000, remaining: 690 }]);
  });

  it("Singtel-UOB: all spend counts to $800; contactless and online share the $30", () => {
    const s = run(card("singtel-uob-card"), [
      spend(100, "contactless"), spend(110, "online"), spend(300, "other"),
      spend(10, null), spend(5, null, today, { taggable: false }),
      spend(500, "online", "2026-12-12"), // previous statement
    ]);
    expect(s).toMatchObject({ cycleStart: "2026-12-13", cycleEnd: "2027-01-12", daysLeft: 21 });
    expect(s.minSpend).toEqual({ spent: 525, required: 800, remaining: 275, met: false });
    expect(s.buckets).toMatchObject([{ spent: 210, cap: 300, cashback: { earned: 21, max: 30 } }, { id: "singtel", spent: 0 }]);
    expect(s.untaggedTotal).toBe(10);
    expect(s.untagged).toHaveLength(1);
  });

  it("Singtel-UOB: minimum met at exactly $800, cashback stops at $30", () => {
    const s = run(card("singtel-uob-card"), [spend(800, "online")]);
    expect(s.minSpend).toMatchObject({ met: true, remaining: 0 });
    expect(s.buckets[0]).toMatchObject({ remaining: 0, cashback: { earned: 30, max: 30 } });
  });

  it("Singtel-UOB: Singtel bills have their own $30 cap at 12%", () => {
    const s = run(card("singtel-uob-card"), [spend(60, "singtel"), spend(100, "online")]);
    expect(s.minSpend).toMatchObject({ spent: 160 });
    expect(s.buckets).toMatchObject([
      { id: "contactless-online", spent: 100 },
      { id: "singtel", spent: 60, cap: 250, remaining: 190, cashback: { earned: 7.2, max: 30 } },
    ]);
    const over = run(card("singtel-uob-card"), [spend(300, "singtel")]);
    expect(over.buckets[1]).toMatchObject({ remaining: 0, cashback: { earned: 30, max: 30 } });
  });

  it("adds cents without float noise and counts the last day as 1 day left", () => {
    const s = run(card("dbs-ww-mastercard"), [spend(0.1, "online"), spend(0.2, "online")], "2026-12-31");
    expect(s.buckets[0].spent).toBe(0.3);
    expect(s.daysLeft).toBe(1);
  });

  it("skips cards without a cap", () => {
    expect(computeCardCaps([card(null), card("uob-prvi-miles")], [], today)).toEqual([]);
  });
});

describe("effectivePaymentChannel", () => {
  it("defaults Apple Pay to contactless, but keeps a correction", () => {
    expect(effectivePaymentChannel({ entrySource: "apple_pay", paymentChannel: null })).toBe("contactless");
    expect(effectivePaymentChannel({ entrySource: "apple_pay", paymentChannel: "other" })).toBe("other");
    expect(effectivePaymentChannel({ entrySource: "manual", paymentChannel: null })).toBeNull();
  });
});

it("asks for a payment type only on ordinary and Other Recurring spend", () => {
  expect([null, "subscription"].map((c) => asksPaymentChannel(c as never))).toEqual([true, true]);
  for (const c of ["insurance", "ilp", "debt", "invest", "bnpl"] as const) {
    expect(asksPaymentChannel(c)).toBe(false);
  }
});
