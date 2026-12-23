import { sgtDayStartIso, sgtNextDayStartIso } from "@/lib/time/sgt";

/** Inclusive calendar-day bounds for transaction history filters (YYYY-MM-DD). */
export type DateRangeFilter = {
  dateFrom?: string;
  dateTo?: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export function parseDateRangeFilter(
  dateFromRaw?: string | null,
  dateToRaw?: string | null
): DateRangeFilter | { error: string } {
  const dateFrom = dateFromRaw?.trim() ?? "";
  const dateTo = dateToRaw?.trim() ?? "";

  if (!dateFrom && !dateTo) return {};

  if (dateFrom && !isIsoDate(dateFrom)) {
    return { error: "dateFrom must be YYYY-MM-DD" };
  }
  if (dateTo && !isIsoDate(dateTo)) {
    return { error: "dateTo must be YYYY-MM-DD" };
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return { error: "dateFrom must be on or before dateTo" };
  }

  const range: DateRangeFilter = {};
  if (dateFrom) range.dateFrom = dateFrom;
  if (dateTo) range.dateTo = dateTo;
  return range;
}

/**
 * Lower bound for savings `occurred_at` (timestamptz), inclusive: the start of
 * `dateFrom` in Singapore time. Calendar days in this app are Singapore days,
 * so a deposit at 07:00 SGT on the 1st belongs to the 1st, not the day before.
 */
export function savingsOccurredAtLowerBound(dateFrom: string): string {
  return sgtDayStartIso(dateFrom);
}

/** Upper bound for savings `occurred_at`, exclusive: the start of the Singapore day after `dateTo`. */
export function savingsOccurredAtUpperBoundExclusive(dateTo: string): string {
  return sgtNextDayStartIso(dateTo);
}
