import { addMonthsYm } from "@/lib/finance/calendar";
import type { IncomeAnalyticsBundle } from "@/lib/income/analytics";
import type { SpendingAnalyticsBundle } from "@/lib/spending/analytics";
import { UNCATEGORIZED_CATEGORY_FILTER } from "@/lib/transactions/types";

/**
 * Dashboard cash-flow maths. Pure functions over the monthly rows already
 * produced by /api/income/analytics and /api/spending/analytics — nothing here
 * invents data; it only slices, sums and compares what those endpoints return.
 */

export type RangeKey = "month" | "3m" | "6m" | "ytd" | "12m";

export const RANGE_OPTIONS: {
  key: RangeKey;
  label: string;
  short: string;
  /** Narrow-screen label. */
  compact: string;
}[] = [
  { key: "month", label: "Month", short: "Month", compact: "Month" },
  { key: "3m", label: "3 months", short: "3M", compact: "3M" },
  { key: "6m", label: "6 months", short: "6M", compact: "6M" },
  { key: "ytd", label: "Year to date", short: "YTD", compact: "YTD" },
  { key: "12m", label: "12 months", short: "12M", compact: "12M" },
];

export type RangeWindow = {
  key: RangeKey;
  /** Months in the selected period, oldest first. */
  months: string[];
  /** Equal-length period immediately before, oldest first. */
  prior: string[];
  /** True when the period includes the current, still-in-progress month. */
  includesCurrentMonth: boolean;
};

function monthsEnding(endYm: string, count: number): string[] {
  const list: string[] = [];
  for (let i = count - 1; i >= 0; i--) list.push(addMonthsYm(endYm, -i));
  return list;
}

/** How far back the month stepper may go (its comparison month must still load). */
export const MAX_MONTHS_BACK = 24;

const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** A valid month the stepper can show, or null when out of range or malformed. */
export function clampMonthYm(ym: string | null | undefined, currentYm: string): string | null {
  if (!ym || !YM_RE.test(ym)) return null;
  if (ym > currentYm) return null;
  if (ym < addMonthsYm(currentYm, -MAX_MONTHS_BACK)) return null;
  return ym;
}

/** Map a stored range (including retired keys) to a current one. */
export function normaliseRangeKey(raw: string | null | undefined): RangeKey | null {
  if (raw === "this-month" || raw === "last-month") return "month";
  return RANGE_OPTIONS.some((o) => o.key === raw) ? (raw as RangeKey) : null;
}

/**
 * The selected period. `monthYm` picks the month for the "month" range
 * (defaults to the current month); other ranges always end at the current month.
 */
export function rangeWindow(key: RangeKey, currentYm: string, monthYm?: string): RangeWindow {
  let end = currentYm;
  let count = 1;
  switch (key) {
    case "month":
      end = monthYm ?? currentYm;
      break;
    case "3m":
      count = 3;
      break;
    case "6m":
      count = 6;
      break;
    case "12m":
      count = 12;
      break;
    case "ytd":
      count = Number(currentYm.slice(5, 7));
      break;
  }
  const months = monthsEnding(end, count);
  const prior = monthsEnding(addMonthsYm(months[0]!, -1), count);
  return { key, months, prior, includesCurrentMonth: months.includes(currentYm) };
}

/**
 * Months to plot for a range: the period itself, padded to at least six for
 * context and ending now — unless the period is older than that view, in which
 * case the plot ends at the period so its highlight stays visible.
 */
export function trendMonths(window: RangeWindow, currentYm: string): string[] {
  const count = Math.max(6, window.months.length);
  const periodEnd = window.months[window.months.length - 1]!;
  const viewStart = addMonthsYm(currentYm, -(count - 1));
  return monthsEnding(periodEnd < viewStart ? periodEnd : currentYm, count);
}

/** Subtitle for the trend chart, e.g. "Last 6 months" or "Apr – Sep 2025". */
export function trendSubtitle(months: string[], currentYm: string): string {
  const first = months[0]!;
  const last = months[months.length - 1]!;
  if (last === currentYm) return `Last ${months.length} months`;
  const from = first.slice(0, 4) === last.slice(0, 4) ? shortMonth(first) : monthYear(first);
  return `${from} – ${monthYear(last)}`;
}

/** Calendar dates covered by a period: first of its first month to the end of its last. */
export function windowDateRange(window: RangeWindow): { dateFrom: string; dateTo: string } {
  const first = window.months[0]!;
  const last = window.months[window.months.length - 1]!;
  const [y, m] = last.split("-").map(Number);
  const lastDay = new Date(y!, m!, 0).getDate();
  return { dateFrom: `${first}-01`, dateTo: `${last}-${String(lastDay).padStart(2, "0")}` };
}

/** Transactions list filtered to one spending category over a dashboard period. */
export function categoryTransactionsHref(
  row: Pick<AmountRow, "id" | "label">,
  window: RangeWindow,
  backHref?: string
): string {
  const { dateFrom, dateTo } = windowDateRange(window);
  const category = row.id === UNCATEGORIZED_CATEGORY_FILTER ? UNCATEGORIZED_CATEGORY_FILTER : row.label;
  const qs = new URLSearchParams({ category, dateFrom, dateTo });
  if (backHref) qs.set("back", backHref);
  return `/transactions?${qs}`;
}

/** Size of one analytics request — matches the app's existing ~5-month fetches. */
export const CHUNK_MONTHS = 6;

export type AnalyticsChunk = { throughYm: string; months: number };

/**
 * Fixed 6-month request windows counted back from the current month, enough to
 * cover `earliestYm`. Fixed boundaries let responses be cached and reused when
 * the user switches range.
 */
export function chunksCovering(earliestYm: string, currentYm: string): AnalyticsChunk[] {
  const chunks: AnalyticsChunk[] = [];
  let through = currentYm;
  // Enough for 12 months plus its comparison period, or the oldest steppable
  // month (MAX_MONTHS_BACK) plus the month before it.
  const maxChunks = Math.ceil((MAX_MONTHS_BACK + 2) / CHUNK_MONTHS);
  for (let i = 0; i < maxChunks; i++) {
    chunks.push({ throughYm: through, months: CHUNK_MONTHS });
    const start = addMonthsYm(through, -(CHUNK_MONTHS - 1));
    if (start <= earliestYm) break;
    through = addMonthsYm(start, -1);
  }
  return chunks;
}

/** The most months one analytics request may cover (the endpoints' own cap). */
export const MAX_MONTHS_PER_REQUEST = 24;

/** One request covering several adjacent chunks: `throughYm` is the newest month. */
export type ChunkRequest = { throughYm: string; months: number; chunks: AnalyticsChunk[] };

/** Months of one chunk, oldest first. */
export function chunkMonths(chunk: AnalyticsChunk): string[] {
  return Array.from({ length: chunk.months }, (_, i) =>
    addMonthsYm(chunk.throughYm, -(chunk.months - 1 - i))
  );
}

/**
 * Group chunks (newest first, as `chunksCovering` returns them) into as few requests as
 * possible: adjacent chunks share one request of up to MAX_MONTHS_PER_REQUEST months (PERF-04).
 * Each month's figures don't depend on the window they were asked in, so splitting the
 * response back into chunks gives the same numbers as asking per chunk.
 */
export function groupChunkRequests(chunks: AnalyticsChunk[]): ChunkRequest[] {
  const groups: ChunkRequest[] = [];
  for (const chunk of chunks) {
    const last = groups[groups.length - 1];
    const oldestInLast = last ? addMonthsYm(last.throughYm, -(last.months - 1)) : null;
    if (
      last &&
      oldestInLast === addMonthsYm(chunk.throughYm, 1) &&
      last.months + chunk.months <= MAX_MONTHS_PER_REQUEST
    ) {
      last.months += chunk.months;
      last.chunks.push(chunk);
    } else {
      groups.push({ throughYm: chunk.throughYm, months: chunk.months, chunks: [chunk] });
    }
  }
  return groups;
}

export type AmountRow = { id: string; label: string; amount: number };

export type MonthFlow = {
  ym: string;
  income: number;
  spending: number;
  incomeBySource: AmountRow[];
  spendingByCategory: AmountRow[];
};

export type MonthFlowMap = Map<string, MonthFlow>;

function emptyMonth(ym: string): MonthFlow {
  return { ym, income: 0, spending: 0, incomeBySource: [], spendingByCategory: [] };
}

/** Merge any number of analytics responses into one month-keyed map. */
export function mergeFlows(
  spending: Pick<SpendingAnalyticsBundle, "monthly">[],
  income: Pick<IncomeAnalyticsBundle, "monthly">[]
): MonthFlowMap {
  const map: MonthFlowMap = new Map();
  const at = (ym: string) => {
    let row = map.get(ym);
    if (!row) {
      row = emptyMonth(ym);
      map.set(ym, row);
    }
    return row;
  };
  for (const bundle of spending) {
    for (const m of bundle.monthly) {
      const row = at(m.ym);
      row.spending = m.total;
      row.spendingByCategory = m.byCategory;
    }
  }
  for (const bundle of income) {
    for (const m of bundle.monthly) {
      const row = at(m.ym);
      row.income = m.total;
      row.incomeBySource = m.byCategory;
    }
  }
  return map;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function sumRows(lists: AmountRow[][]): AmountRow[] {
  const totals = new Map<string, AmountRow>();
  for (const list of lists) {
    for (const r of list) {
      const prev = totals.get(r.id);
      if (prev) prev.amount += r.amount;
      else totals.set(r.id, { ...r });
    }
  }
  return [...totals.values()]
    .map((r) => ({ ...r, amount: round2(r.amount) }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

export type FlowSummary = {
  income: number;
  spending: number;
  net: number;
  /** Net ÷ income; null when there is no income to divide by. */
  savingsRate: number | null;
  /** Months in the period that have any recorded activity. */
  activeMonths: number;
  spendingByCategory: AmountRow[];
  incomeBySource: AmountRow[];
};

export function summariseFlows(flows: MonthFlowMap, months: string[]): FlowSummary {
  const rows = months.map((ym) => flows.get(ym) ?? emptyMonth(ym));
  const income = round2(rows.reduce((s, r) => s + r.income, 0));
  const spending = round2(rows.reduce((s, r) => s + r.spending, 0));
  const net = round2(income - spending);
  return {
    income,
    spending,
    net,
    savingsRate: income > 0 ? net / income : null,
    activeMonths: rows.filter((r) => r.income > 0 || r.spending > 0).length,
    spendingByCategory: sumRows(rows.map((r) => r.spendingByCategory)),
    incomeBySource: sumRows(rows.map((r) => r.incomeBySource)),
  };
}

/** Percentage change, or null when the earlier figure can't anchor a comparison. */
export function pctChange(current: number, previous: number): number | null {
  if (!(previous > 0)) return null;
  return ((current - previous) / previous) * 100;
}

/** Id of the rolled-up "Other" row from `topWithOther`. */
export const OTHER_ID = "__other__";

export type RankedShare = AmountRow & {
  share: number;
  /** For the rolled-up "Other" row: the rows it groups, largest first. */
  children?: RankedShare[];
};

/** Top `limit` rows with the remainder rolled into "Other"; shares are of the grand total. */
export function topWithOther(rows: AmountRow[], limit: number): RankedShare[] {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (total <= 0) return [];
  const sorted = [...rows].sort((a, b) => b.amount - a.amount);
  // A single leftover row is shown as itself rather than as a one-item "Other".
  const cut = sorted.length === limit + 1 ? sorted.length : limit;
  const head = sorted.slice(0, cut);
  const rest = sorted.slice(cut);
  const out: RankedShare[] = head.map((r) => ({ ...r, share: r.amount / total }));
  if (rest.length > 0) {
    const other = round2(rest.reduce((s, r) => s + r.amount, 0));
    out.push({
      id: OTHER_ID,
      label: `Other (${rest.length})`,
      amount: other,
      share: other / total,
      children: rest.map((r) => ({ ...r, share: r.amount / total })),
    });
  }
  return out;
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function shortMonth(ym: string): string {
  return MONTH_NAMES[Number(ym.slice(5, 7)) - 1] ?? ym;
}

export function monthYear(ym: string): string {
  return `${shortMonth(ym)} ${ym.slice(0, 4)}`;
}

/** Human label for a period, e.g. "1–17 Nov 2026" or "Jun – Nov 2026". */
export function periodLabel(window: RangeWindow, todayYmd: string): string {
  const first = window.months[0]!;
  const last = window.months[window.months.length - 1]!;
  if (window.months.length === 1) {
    if (window.includesCurrentMonth) {
      const day = Number(todayYmd.slice(8, 10));
      return day > 1 ? `1–${day} ${monthYear(last)}` : `1 ${monthYear(last)}`;
    }
    return monthYear(last);
  }
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const from = sameYear ? shortMonth(first) : monthYear(first);
  const suffix = window.includesCurrentMonth ? " to date" : "";
  return `${from} – ${monthYear(last)}${suffix}`;
}

/** Label for the comparison period, e.g. "Oct" or "Mar – May". */
export function priorLabel(window: RangeWindow): string {
  const first = window.prior[0]!;
  const last = window.prior[window.prior.length - 1]!;
  if (window.prior.length === 1) return shortMonth(last);
  return `${shortMonth(first)} – ${shortMonth(last)}`;
}

/** Share of the calendar month that has elapsed (0–1) for a YYYY-MM-DD date. */
export function monthElapsed(todayYmd: string): number {
  const [y, m, d] = todayYmd.split("-").map(Number);
  const days = new Date(y!, m!, 0).getDate();
  return Math.min(1, Math.max(0, d! / days));
}
