import {
  DEFAULT_POKER_DATE_RANGE,
  filterSessionsByDateRange,
  POKER_DATE_RANGE_PRESETS,
  type PokerDateRangeValue,
} from "@/lib/poker/date-range";
import {
  filterByOnlineMode,
  filterPokerSessions,
  type PokerOnlineMode,
  type PokerSessionTypeFilter,
} from "@/lib/poker/filter-sessions";
import type { PokerSession } from "@/lib/poker/types";

export type PokerStatsView = "dashboard" | "sessions";

/** The one set of filters that scopes the whole statistics page. Lives in the URL. */
export type PokerStatsFilters = {
  view: PokerStatsView;
  range: PokerDateRangeValue;
  sessionType: PokerSessionTypeFilter;
  mode: PokerOnlineMode;
  /** "" means every location. */
  location: string;
};

type Params = Pick<URLSearchParams, "get">;

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function ymdOrEmpty(value: string | null): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

/** `tab`, `mode` and `location` keep their old names, so existing links still open. */
export function parsePokerStatsFilters(params: Params): PokerStatsFilters {
  return {
    view: params.get("tab") === "sessions" ? "sessions" : "dashboard",
    range: {
      preset: oneOf(
        params.get("range"),
        POKER_DATE_RANGE_PRESETS.map((p) => p.id),
        DEFAULT_POKER_DATE_RANGE.preset
      ),
      customStart: ymdOrEmpty(params.get("from")),
      customEnd: ymdOrEmpty(params.get("to")),
    },
    sessionType: oneOf(params.get("type"), ["all", "cash_game", "tournament"] as const, "all"),
    mode: oneOf(params.get("mode"), ["all", "online", "offline"] as const, "all"),
    location: params.get("location") ?? "",
  };
}

export function pokerStatsFiltersQuery(filters: PokerStatsFilters): string {
  const params = new URLSearchParams();
  if (filters.view === "sessions") params.set("tab", "sessions");
  if (filters.range.preset !== DEFAULT_POKER_DATE_RANGE.preset) {
    params.set("range", filters.range.preset);
  }
  if (filters.range.preset === "custom") {
    if (filters.range.customStart) params.set("from", filters.range.customStart);
    if (filters.range.customEnd) params.set("to", filters.range.customEnd);
  }
  if (filters.sessionType !== "all") params.set("type", filters.sessionType);
  if (filters.mode !== "all") params.set("mode", filters.mode);
  if (filters.location) params.set("location", filters.location);
  return params.toString();
}

export type PokerStatsScope = {
  /** Every filter applied. */
  sessions: PokerSession[];
  /** All but location: feeds the location list, so the others stay selectable. */
  anyLocation: PokerSession[];
  /** All but period: feeds this month vs last month. */
  anyPeriod: PokerSession[];
};

export function scopePokerSessions(
  sessions: PokerSession[],
  filters: PokerStatsFilters,
  now?: Date
): PokerStatsScope {
  const byKind = filterPokerSessions(filterByOnlineMode(sessions, filters.mode), {
    sessionType: filters.sessionType,
    gameId: "",
    location: "",
  });
  const atLocation = (rows: PokerSession[]) =>
    filterPokerSessions(rows, { sessionType: "all", gameId: "", location: filters.location });
  const anyLocation = filterSessionsByDateRange(byKind, filters.range, now);
  return {
    sessions: atLocation(anyLocation),
    anyLocation,
    anyPeriod: atLocation(byKind),
  };
}

/** Round axis ticks that cover every value and always include zero, ascending. */
export function axisTicks(values: number[], target = 4): number[] {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const rough = (max - min || 100) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = magnitude * [1, 2, 5, 10].find((m) => m * magnitude >= rough * 0.999)!;
  const first = Math.floor(min / step);
  const last = Math.max(Math.ceil(max / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}
