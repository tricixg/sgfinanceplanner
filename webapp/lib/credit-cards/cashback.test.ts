import { describe, expect, it } from "vitest";
import { summarizeCashback, type CashbackRow } from "@/lib/credit-cards/cashback";

const row = (creditCardId: string, creditedAt: string, amount: number): CashbackRow => ({
  creditCardId,
  cardStatementId: `${creditCardId}-${creditedAt}`,
  amount,
  creditedAt,
});

describe("summarizeCashback", () => {
  const cards = [
    { id: "a", name: "Card A" },
    { id: "b", name: "Card B" },
    { id: "c", name: "Card C (no cashback logged)" },
  ];
  const rows = [
    row("a", "2025-06-21", 20), // all time only (older than 12 months)
    row("a", "2025-12-21", 30.1), // last 12 months, last year
    row("a", "2026-01-21", 40.2),
    row("a", "2026-02-21", 0), // checked, none
    row("b", "2026-12-05", 15.55),
  ];
  const summary = summarizeCashback(rows, cards, "2026-12-21");

  it("totals each card for all time, this year and the last 12 months", () => {
    expect(summary.cards).toEqual([
      {
        creditCardId: "a",
        cardName: "Card A",
        lifetime: 90.3,
        thisYear: 40.2,
        last12Months: 40.2,
        statementsLogged: 4,
        zeroMonths: 1,
        lastCreditedAt: "2026-02-21",
      },
      {
        creditCardId: "b",
        cardName: "Card B",
        lifetime: 15.55,
        thisYear: 15.55,
        last12Months: 15.55,
        statementsLogged: 1,
        zeroMonths: 0,
        lastCreditedAt: "2026-12-05",
      },
    ]);
  });

  it("leaves out cards with nothing logged", () => {
    expect(summary.cards.map((c) => c.creditCardId)).not.toContain("c");
  });

  it("gives the last 12 calendar months, oldest first", () => {
    expect(summary.monthly).toHaveLength(12);
    expect(summary.monthly[0]).toEqual({ ym: "2026-01", total: 40.2 });
    expect(summary.monthly[11]).toEqual({ ym: "2026-12", total: 15.55 });
  });

  it("adds up the overall totals", () => {
    expect(summary.totals).toEqual({ lifetime: 105.85, thisYear: 55.75, last12Months: 55.75 });
  });
});
