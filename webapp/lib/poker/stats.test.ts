import { describe, expect, it } from "vitest";
import {
  buildPokerStats,
  cashGameSessionLengthBuckets,
  pokerCompareMonths,
  pokerMonthBuckets,
  pokerSessionYears,
  pokerWeekdayBuckets,
  pokerYearBuckets,
} from "@/lib/poker/stats";
import type { PokerSession } from "@/lib/poker/types";
import { pokerProfit } from "@/lib/poker/types";

function session(partial: Partial<PokerSession> & Pick<PokerSession, "playedAt">): PokerSession {
  return {
    id: "s1",
    userId: "u1",
    sessionType: "cash_game",
    buyIn: 100,
    cashOut: 150,
    location: "Home",
    isOnline: false,
    tournamentName: null,
    gameId: null,
    game: null,
    eventName: null,
    tournamentResult: null,
    tournamentPlace: null,
    tournamentEntries: null,
    amountWon: null,
    rebuyAmount: 0,
    bountyAmount: 0,
    hours: 2,
    note: "",
    currency: "SGD",
    fxRateToSgd: 1,
    fxRateManual: false,
    financialAccountId: null,
    savingsTransactionId: null,
    createdAt: "",
    ...partial,
  };
}

describe("buildPokerStats", () => {
  it("aggregates profit by slice", () => {
    const stats = buildPokerStats([
      session({ id: "1", playedAt: "2026-05-01", buyIn: 100, cashOut: 200 }),
      session({
        id: "2",
        playedAt: "2026-05-02",
        sessionType: "tournament",
        buyIn: 50,
        cashOut: 0,
        amountWon: 0,
        tournamentResult: "busted",
      }),
    ]);
    expect(stats.overview.financial.all.netProfit).toBe(50);
    expect(stats.overview.financial.cash_game.netProfit).toBe(100);
    expect(stats.overview.financial.tournament.netProfit).toBe(-50);
  });

  it("converts mixed currencies to SGD for totals", () => {
    const stats = buildPokerStats([
      session({ id: "1", playedAt: "2026-05-01", buyIn: 100, cashOut: 200, currency: "SGD" }),
      session({
        id: "2",
        playedAt: "2026-05-02",
        buyIn: 100,
        cashOut: 200,
        currency: "USD",
        fxRateToSgd: 1.35,
      }),
    ]);
    expect(stats.overview.financial.all.netProfit).toBe(235);
  });

  it("groups locations", () => {
    const stats = buildPokerStats([
      session({ id: "1", playedAt: "2026-05-01", location: "Club" }),
      session({ id: "2", playedAt: "2026-05-02", location: "Club", cashOut: 50 }),
    ]);
    expect(stats.locations).toHaveLength(1);
    expect(stats.locations[0]!.location).toBe("Club");
    expect(stats.locations[0]!.sessions).toBe(2);
  });
});

describe("cashGameSessionLengthBuckets", () => {
  it("ignores tournaments and sessions without hours", () => {
    const rows = cashGameSessionLengthBuckets([
      session({ id: "1", playedAt: "2026-01-01", hours: 1.5, buyIn: 100, cashOut: 150 }),
      session({ id: "2", playedAt: "2026-01-02", hours: null, buyIn: 100, cashOut: 120 }),
      session({
        id: "3",
        playedAt: "2026-01-03",
        sessionType: "tournament",
        hours: 3,
        buyIn: 50,
        cashOut: 0,
        amountWon: 0,
        tournamentResult: "busted",
      }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label).toBe("1-2h");
    expect(rows[0]!.netProfit).toBe(50);
  });
});

describe("profit buckets", () => {
  const rows = [
    session({ id: "1", playedAt: "2025-05-03", cashOut: 200 }), // Saturday
    session({ id: "2", playedAt: "2026-05-04", cashOut: 130 }), // Monday
    session({
      id: "3",
      playedAt: "2026-01-04", // Sunday
      sessionType: "tournament",
      buyIn: 50,
      cashOut: 0,
      amountWon: 0,
      tournamentResult: "busted",
    }),
  ];

  it("groups months across years, or within one", () => {
    expect(pokerMonthBuckets(rows).map((b) => [b.label, b.netProfit])).toEqual([
      ["Jan", -50],
      ["May", 130],
    ]);
    expect(pokerMonthBuckets(rows, "2025").map((b) => [b.label, b.netProfit])).toEqual([
      ["May", 100],
    ]);
  });

  it("orders weekdays from Monday and includes tournaments", () => {
    expect(pokerWeekdayBuckets(rows).map((b) => b.label)).toEqual(["Mon", "Sat", "Sun"]);
  });

  it("lists years", () => {
    expect(pokerYearBuckets(rows).map((b) => b.label)).toEqual(["2025", "2026"]);
    expect(pokerSessionYears(rows)).toEqual(["2026", "2025"]);
  });
});

describe("pokerCompareMonths", () => {
  it("uses the SGT month and rolls back over the new year", () => {
    expect(pokerCompareMonths(new Date("2025-12-31T17:00:00Z"))).toEqual({
      currentYm: "2026-01",
      previousYm: "2025-12",
    });
  });
});

describe("pokerProfit re-export", () => {
  it("matches session profit", () => {
    expect(
      pokerProfit({ sessionType: "cash_game", buyIn: 100, cashOut: 180, amountWon: null })
    ).toBe(80);
  });
});
