import { pokerProfitSgd } from "@/lib/fx/convert";
import { pokerPlayedAtToLedgerIso } from "@/lib/poker/played-at";
import type { PokerSession } from "@/lib/poker/types";
import { sgtParts } from "@/lib/time/sgt";

export type TrendRange = "1W" | "1M" | "3M" | "YTD" | "1Y" | "3Y" | "MAX";

export type BankrollTrendPoint = {
  sessionId: string;
  playedAt: string;
  x: number;
  cash: number;
  tourney: number;
  total: number;
};

export function playedAtMs(playedAt: string): number {
  return new Date(pokerPlayedAtToLedgerIso(playedAt)).getTime();
}

/** Build cumulative cash / tourney / total series (one point per session, ascending). */
export function buildBankrollTrendSeries(sessions: PokerSession[]): BankrollTrendPoint[] {
  const sorted = [...sessions].sort((a, b) => a.playedAt.localeCompare(b.playedAt));
  let runningCash = 0;
  let runningTourney = 0;

  return sorted.map((s) => {
    const profit = pokerProfitSgd(s);
    if (s.sessionType === "tournament") {
      runningTourney += profit;
    } else {
      runningCash += profit;
    }
    return {
      sessionId: s.id,
      playedAt: s.playedAt,
      x: playedAtMs(s.playedAt),
      cash: runningCash,
      tourney: runningTourney,
      total: runningCash + runningTourney,
    };
  });
}

export function startOfSgtDayMs(year: number, month: number, day: number): number {
  return new Date(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T00:00:00+08:00`).getTime();
}

/** Window start timestamp (SGT calendar) for a trend range. */
export function trendRangeStartMs(range: TrendRange, now: Date = new Date()): number | null {
  if (range === "MAX") return null;

  const p = sgtParts(now);
  const y = Number(p.year);
  const m = Number(p.month);
  const d = Number(p.day);

  if (range === "YTD") {
    return startOfSgtDayMs(y, 1, 1);
  }

  const anchor = startOfSgtDayMs(y, m, d);

  if (range === "1W") {
    return anchor - 7 * 24 * 60 * 60 * 1000;
  }
  if (range === "1M") {
    const prevM = m === 1 ? 12 : m - 1;
    const prevY = m === 1 ? y - 1 : y;
    const lastDay = new Date(prevY, prevM, 0).getDate();
    const dayClamped = Math.min(d, lastDay);
    return startOfSgtDayMs(prevY, prevM, dayClamped);
  }
  if (range === "3M") {
    let tm = m - 3;
    let ty = y;
    while (tm <= 0) {
      tm += 12;
      ty -= 1;
    }
    const lastDay = new Date(ty, tm, 0).getDate();
    const dayClamped = Math.min(d, lastDay);
    return startOfSgtDayMs(ty, tm, dayClamped);
  }
  if (range === "1Y") {
    const lastDay = new Date(y - 1, m, 0).getDate();
    const dayClamped = Math.min(d, lastDay);
    return startOfSgtDayMs(y - 1, m, dayClamped);
  }
  if (range === "3Y") {
    return startOfSgtDayMs(y - 3, m, d);
  }

  return null;
}
