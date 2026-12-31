import {
  pokerBuyInSgd,
  pokerCashOutDisplaySgd,
  pokerProfitSgd,
} from "@/lib/fx/convert";
import { pokerLocationKey } from "@/lib/poker/filter-sessions";
import { pokerPlayedAtYmd, ymFromPokerPlayedAt } from "@/lib/poker/played-at";
import type { PokerSession, PokerSessionType } from "@/lib/poker/types";
import { sessionGameLabel } from "@/lib/poker/types";
import { sgtTodayYmd } from "@/lib/time/sgt";

export type StatsSlice = PokerSessionType | "all";

export type FinancialTotals = {
  buyIn: number;
  cashOut: number;
  netProfit: number;
};

export type SessionMetrics = {
  sessions: number;
  hours: number;
  netProfit: number;
  hourly: number | null;
  roi: number | null;
  wonPct: number | null;
  avgBuyIn: number | null;
  avgProfit: number | null;
};

export type GameBreakdownRow = {
  key: string;
  label: string;
  hours: number;
  hourly: number | null;
  netProfit: number;
  sessions: number;
};

export type LocationBreakdownRow = {
  location: string;
  sessions: number;
  hours: number;
  hourly: number | null;
  netProfit: number;
  wonPct: number | null;
  cashSessions: number;
  tournamentSessions: number;
};

export type PeriodComparison = {
  sessions: number;
  hours: number;
  netProfit: number;
  hourly: number | null;
  roi: number | null;
};

export type ChartBucket = {
  label: string;
  netProfit: number;
  hours: number;
  hourly: number | null;
  sessions: number;
};

const CASH_SESSION_LENGTH_RANGES: { label: string; min: number; max: number }[] = [
  { label: "1-2h", min: 1, max: 2 },
  { label: "2-3h", min: 2, max: 3 },
  { label: "3-4h", min: 3, max: 4 },
  { label: "4-5h", min: 4, max: 5 },
  { label: "5-6h", min: 5, max: 6 },
  { label: "6-7h", min: 6, max: 7 },
  { label: "7h+", min: 7, max: Infinity },
];

function sessionLengthBucket(hours: number): (typeof CASH_SESSION_LENGTH_RANGES)[number] | null {
  if (!Number.isFinite(hours) || hours < 1) return null;
  return (
    CASH_SESSION_LENGTH_RANGES.find((b) => hours >= b.min && (b.max === Infinity || hours < b.max)) ??
    null
  );
}

type SessionLengthAccumulator = {
  label: string;
  sessions: number;
  hours: number;
  netProfit: number;
};

/** Cash-game P/L by session length (hours), SGD. */
export function cashGameSessionLengthBuckets(sessions: PokerSession[]): ChartBucket[] {
  const map = new Map<string, SessionLengthAccumulator>();

  for (const range of CASH_SESSION_LENGTH_RANGES) {
    map.set(range.label, {
      label: range.label,
      sessions: 0,
      hours: 0,
      netProfit: 0,
    });
  }

  for (const s of sessions) {
    if (s.sessionType !== "cash_game") continue;
    const h = s.hours;
    if (h == null || h < 1) continue;
    const range = sessionLengthBucket(h);
    if (!range) continue;
    const row = map.get(range.label)!;
    row.sessions += 1;
    row.hours += h;
    row.netProfit += pokerProfitSgd(s);
  }

  return [...map.values()]
    .filter((r) => r.sessions > 0)
    .map((r) => ({
      label: r.label,
      sessions: r.sessions,
      hours: r.hours,
      netProfit: r.netProfit,
      hourly: r.hours > 0 ? r.netProfit / r.hours : null,
    }));
}

export type PokerStatsBundle = {
  sessions: PokerSession[];
  overview: {
    totalNetProfit: number;
    financial: Record<StatsSlice, FinancialTotals>;
    metrics: Record<StatsSlice, SessionMetrics>;
    games: GameBreakdownRow[];
    monthCompare: {
      current: PeriodComparison;
      previous: PeriodComparison;
    };
  };
  locations: LocationBreakdownRow[];
};

function sliceSessions(sessions: PokerSession[], slice: StatsSlice): PokerSession[] {
  if (slice === "all") return sessions;
  return sessions.filter((s) => s.sessionType === slice);
}

function sumBuyIn(sessions: PokerSession[]): number {
  return sessions.reduce((s, x) => s + pokerBuyInSgd(x), 0);
}

function sumCashOutDisplay(sessions: PokerSession[]): number {
  return sessions.reduce((s, x) => s + pokerCashOutDisplaySgd(x), 0);
}

export function financialTotals(sessions: PokerSession[]): FinancialTotals {
  const buyIn = sumBuyIn(sessions);
  const netProfit = sessions.reduce((s, x) => s + pokerProfitSgd(x), 0);
  return {
    buyIn,
    cashOut: sumCashOutDisplay(sessions),
    netProfit,
  };
}

export function sessionMetrics(sessions: PokerSession[]): SessionMetrics {
  const count = sessions.length;
  const hours = sessions.reduce((s, x) => s + (x.hours ?? 0), 0);
  const netProfit = sessions.reduce((s, x) => s + pokerProfitSgd(x), 0);
  const buyIn = sumBuyIn(sessions);
  const wins = sessions.filter((x) => pokerProfitSgd(x) > 0).length;

  return {
    sessions: count,
    hours,
    netProfit,
    hourly: hours > 0 ? netProfit / hours : null,
    roi: buyIn > 0 ? (netProfit / buyIn) * 100 : null,
    wonPct: count > 0 ? (wins / count) * 100 : null,
    avgBuyIn: count > 0 ? buyIn / count : null,
    avgProfit: count > 0 ? netProfit / count : null,
  };
}

function gameKey(session: PokerSession): string {
  if (session.sessionType === "tournament") {
    return `tournament:${session.tournamentName ?? "unknown"}`;
  }
  return session.gameId ? `game:${session.gameId}` : "game:unknown";
}

export function gameBreakdown(sessions: PokerSession[]): GameBreakdownRow[] {
  const cash = sessions.filter((s) => s.sessionType === "cash_game");
  const map = new Map<string, GameBreakdownRow>();

  for (const s of cash) {
    const key = gameKey(s);
    const label = sessionGameLabel(s);
    const row = map.get(key) ?? {
      key,
      label,
      hours: 0,
      hourly: null,
      netProfit: 0,
      sessions: 0,
    };
    row.hours += s.hours ?? 0;
    row.netProfit += pokerProfitSgd(s);
    row.sessions += 1;
    map.set(key, row);
  }

  return [...map.values()]
    .map((r) => ({
      ...r,
      hourly: r.hours > 0 ? r.netProfit / r.hours : null,
    }))
    .sort((a, b) => b.netProfit - a.netProfit);
}

export function locationBreakdown(sessions: PokerSession[]): LocationBreakdownRow[] {
  const map = new Map<string, LocationBreakdownRow>();

  for (const s of sessions) {
    const loc = pokerLocationKey(s);
    const row = map.get(loc) ?? {
      location: loc,
      sessions: 0,
      hours: 0,
      hourly: null,
      netProfit: 0,
      wonPct: null,
      cashSessions: 0,
      tournamentSessions: 0,
    };
    row.sessions += 1;
    row.hours += s.hours ?? 0;
    row.netProfit += pokerProfitSgd(s);
    if (s.sessionType === "cash_game") row.cashSessions += 1;
    else row.tournamentSessions += 1;
    map.set(loc, row);
  }

  return [...map.values()]
    .map((r) => {
      const locSessions = sessions.filter(
        (s) => pokerLocationKey(s) === r.location
      );
      const wins = locSessions.filter((x) => pokerProfitSgd(x) > 0).length;
      return {
        ...r,
        hourly: r.hours > 0 ? r.netProfit / r.hours : null,
        wonPct: r.sessions > 0 ? (wins / r.sessions) * 100 : null,
      };
    })
    .sort((a, b) => b.netProfit - a.netProfit);
}

function ymFromDate(playedAt: string): string {
  return ymFromPokerPlayedAt(playedAt);
}

function periodComparison(
  sessions: PokerSession[],
  ym: string
): PeriodComparison {
  const inMonth = sessions.filter((s) => ymFromDate(s.playedAt) === ym);
  const m = sessionMetrics(inMonth);
  return {
    sessions: m.sessions,
    hours: m.hours,
    netProfit: m.netProfit,
    hourly: m.hourly,
    roi: m.roi,
  };
}

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function chartBuckets(
  sessions: PokerSession[],
  bucketFn: (s: PokerSession) => string,
  sortLabels?: (a: string, b: string) => number
): ChartBucket[] {
  const map = new Map<string, ChartBucket>();

  for (const s of sessions) {
    const label = bucketFn(s);
    const row = map.get(label) ?? {
      label,
      netProfit: 0,
      hours: 0,
      hourly: null,
      sessions: 0,
    };
    row.netProfit += pokerProfitSgd(s);
    row.hours += s.hours ?? 0;
    row.sessions += 1;
    map.set(label, row);
  }

  let rows = [...map.values()].map((r) => ({
    ...r,
    hourly: r.hours > 0 ? r.netProfit / r.hours : null,
  }));

  if (sortLabels) {
    rows = rows.sort((a, b) => sortLabels(a.label, b.label));
  }
  return rows;
}

export function pokerMonthBuckets(sessions: PokerSession[], year?: string): ChartBucket[] {
  const filtered = year
    ? sessions.filter((s) => ymFromPokerPlayedAt(s.playedAt).slice(0, 4) === year)
    : sessions;
  return chartBuckets(
    filtered,
    (s) => {
      const ym = ymFromPokerPlayedAt(s.playedAt);
      return pokerMonthName(ym) ?? ym.slice(5, 7);
    },
    (a, b) => MONTH_NAMES.indexOf(a) - MONTH_NAMES.indexOf(b)
  );
}

export function pokerWeekdayBuckets(sessions: PokerSession[]): ChartBucket[] {
  return chartBuckets(
    sessions,
    // playedAt is an SGT calendar date, so read its weekday without a time zone shift.
    (s) => WEEKDAY_LABELS[(new Date(`${pokerPlayedAtYmd(s.playedAt)}T00:00:00Z`).getUTCDay() + 6) % 7]!,
    (a, b) => WEEKDAY_LABELS.indexOf(a) - WEEKDAY_LABELS.indexOf(b)
  );
}

export function pokerYearBuckets(sessions: PokerSession[]): ChartBucket[] {
  return chartBuckets(
    sessions,
    (s) => ymFromPokerPlayedAt(s.playedAt).slice(0, 4),
    (a, b) => a.localeCompare(b)
  );
}

/** Years with at least one session, most recent first. */
export function pokerSessionYears(sessions: PokerSession[]): string[] {
  const years = new Set(sessions.map((s) => ymFromPokerPlayedAt(s.playedAt).slice(0, 4)));
  return [...years].sort((a, b) => b.localeCompare(a));
}

/** "2026-05" → "May". */
export function pokerMonthName(ym: string): string | undefined {
  return MONTH_NAMES[parseInt(ym.slice(5, 7), 10) - 1];
}

/** This month and the one before it, in SGT. */
export function pokerCompareMonths(now?: Date): { currentYm: string; previousYm: string } {
  const currentYm = sgtTodayYmd(now).slice(0, 7);
  const [y, m] = currentYm.split("-").map(Number) as [number, number];
  const previousYm = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { currentYm, previousYm };
}

export function buildPokerStats(sessions: PokerSession[]): PokerStatsBundle {
  const { currentYm, previousYm } = pokerCompareMonths();

  const slices: StatsSlice[] = ["cash_game", "tournament", "all"];
  const financial = {} as Record<StatsSlice, FinancialTotals>;
  const metrics = {} as Record<StatsSlice, SessionMetrics>;

  for (const slice of slices) {
    const subset = sliceSessions(sessions, slice);
    financial[slice] = financialTotals(subset);
    metrics[slice] = sessionMetrics(subset);
  }

  return {
    sessions: [...sessions].sort((a, b) => b.playedAt.localeCompare(a.playedAt)),
    overview: {
      totalNetProfit: financial.all.netProfit,
      financial,
      metrics,
      games: gameBreakdown(sessions),
      monthCompare: {
        current: periodComparison(sessions, currentYm),
        previous: periodComparison(sessions, previousYm),
      },
    },
    locations: locationBreakdown(sessions),
  };
}
