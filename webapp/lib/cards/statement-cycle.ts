/** Date helpers for card statement cycles (UTC calendar dates as YYYY-MM-DD). */

export function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatYmd(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Clamp `day` into month (e.g. day 31 in Feb → last day of Feb). */
export function clampDayInMonth(year: number, monthIndex: number, day: number): string {
  const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const d = Math.min(Math.max(1, day), last);
  return formatYmd(new Date(Date.UTC(year, monthIndex, d)));
}

export function addDaysYmd(ymd: string, delta: number): string {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + delta);
  return formatYmd(d);
}

export function addMonthsYmd(ymd: string, months: number): string {
  const d = parseYmd(ymd);
  const targetMonth = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  const year = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const monthIndex = ((targetMonth % 12) + 12) % 12;
  return clampDayInMonth(year, monthIndex, day);
}

/**
 * Statement close one cycle before `closeDate`, re-clamping the card's canonical
 * `statementDay` into the previous month — NOT shifting `closeDate` by its own
 * day-of-month. `closeDate` may already be clamped (e.g. Feb 28 for statementDay
 * 31), and shifting from a clamped day would silently degrade the day forever
 * (Feb 28 - 1 month → Jan 28, instead of the correct Jan 31), producing
 * overlapping cycle ranges for statement days 29–31.
 */
function previousStatementClose(closeDate: string, statementDay: number): string {
  const d = parseYmd(closeDate);
  let monthIndex = d.getUTCMonth() - 1;
  let year = d.getUTCFullYear();
  if (monthIndex < 0) {
    monthIndex = 11;
    year -= 1;
  }
  return clampDayInMonth(year, monthIndex, statementDay);
}

/**
 * Billing cycle for a statement that closes on `statementCloseDate` (statement day).
 * Spend counts from the day after the previous close through the close date inclusive
 * (e.g. statement day 21 → Apr 22 … May 21).
 */
export function cycleBoundsFromClose(
  statementCloseDate: string,
  statementDay: number
): { cycleStart: string; cycleEnd: string } {
  const cycleEnd = statementCloseDate;
  const previousClose = previousStatementClose(statementCloseDate, statementDay);
  const cycleStart = addDaysYmd(previousClose, 1);
  return { cycleStart, cycleEnd };
}

/** Payment due = `paymentDueDay` in the month after the statement close month. */
export function paymentDueDate(statementCloseDate: string, paymentDueDay: number): string {
  const close = parseYmd(statementCloseDate);
  let year = close.getUTCFullYear();
  let monthIndex = close.getUTCMonth() + 1;
  if (monthIndex > 11) {
    monthIndex = 0;
    year += 1;
  }
  return clampDayInMonth(year, monthIndex, paymentDueDay);
}

/**
 * Cycle still open as of `asOfDate`. On the statement close date itself the
 * statement already counts as closed (see `isStatementClosed`), so the open
 * cycle is the next one — otherwise the just-closed statement would be counted
 * both as carried forward and as open-cycle spend.
 */
export function openCycleBounds(
  statementDay: number,
  asOfDate: string
): { cycleStart: string; cycleEnd: string; statementClose: string } {
  const statementClose = statementCloseForSpend(addDaysYmd(asOfDate, 1), statementDay);
  const { cycleStart, cycleEnd } = cycleBoundsFromClose(statementClose, statementDay);
  return { cycleStart, cycleEnd, statementClose };
}

/** Assign expense `spentAt` to the statement close date for its cycle. */
export function statementCloseForSpend(
  spentAt: string,
  statementDay: number
): string {
  const d = parseYmd(spentAt);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const dom = d.getUTCDate();

  let closeYear = y;
  let closeMonth = m;
  if (dom > statementDay) {
    closeMonth += 1;
    if (closeMonth > 11) {
      closeMonth = 0;
      closeYear += 1;
    }
  }

  return clampDayInMonth(closeYear, closeMonth, statementDay);
}

/** Last `count` statement close dates on or before `asOfDate`, newest first. */
export function recentStatementCloseDates(
  statementDay: number,
  count: number,
  asOfDate: string
): string[] {
  const { statementClose: currentClose } = openCycleBounds(statementDay, asOfDate);
  const out: string[] = [];
  let close = currentClose;

  const d = parseYmd(asOfDate);
  const closeD = parseYmd(close);
  if (closeD > d) {
    close = previousStatementClose(close, statementDay);
  }

  for (let i = 0; i < count; i++) {
    out.push(close);
    close = previousStatementClose(close, statementDay);
  }
  return out;
}

export function isDateInRange(
  ymd: string,
  start: string,
  end: string
): boolean {
  return ymd >= start && ymd <= end;
}

/** Statement appears in the closed table on its statement close date (inclusive). */
export function isStatementClosed(
  statementCloseDate: string,
  asOfDate: string
): boolean {
  return statementCloseDate <= asOfDate;
}

/** Display label for a statement batch month, e.g. "2026-06" → "June 2026". */
export function statementBatchMonthLabel(ym: string): string {
  return new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-SG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
