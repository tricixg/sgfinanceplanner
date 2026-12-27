import {
  addDaysYmd,
  clampDayInMonth,
  openCycleBounds,
  paymentDueDate,
} from "@/lib/cards/statement-cycle";
import { latestClosedOf } from "./latest";
import type { DbCardStatement } from "./mappers";

/**
 * A card has one statement per calendar month. When the card's statement day changes:
 * - the newest statement moves to the new day if nothing has been entered on it yet;
 * - every other recorded statement keeps the dates it was recorded with;
 * - months not recorded yet use the new day.
 *
 * Before this rule, changing the day created a second set of rows and left the old ones in
 * place, so a card can have two rows in a month; `resolveStatements` picks the one that counts.
 */

type CardDays = { statementDay: number; paymentDueDay: number };

export function shiftYm(ym: string, months: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7);
}

/** The date `statementDay` falls on in month `ym` (day 31 → 28 Feb). */
export function closeInMonth(ym: string, statementDay: number): string {
  const [y, m] = ym.split("-").map(Number);
  return clampDayInMonth(y, m - 1, statementDay);
}

/** Whether anything has been entered or paid on the statement. */
export function hasStatementData(
  row: DbCardStatement,
  cashbackIds: ReadonlySet<string>
): boolean {
  return (
    row.actualAmount != null ||
    row.statementAmount != null ||
    row.minimumDue != null ||
    row.amountPaid > 0 ||
    row.paidAt != null ||
    cashbackIds.has(row.id)
  );
}

/**
 * Whether the card's statement day was never in use: nothing entered on any statement, and all
 * of them were filled in together when the card was added. Changing the day then corrects a
 * wrong entry, so all the blank statements move, not only the newest.
 */
function isUnusedBackfill(rows: DbCardStatement[], cashbackIds: ReadonlySet<string>): boolean {
  const days = new Set(rows.map((r) => r.createdAt?.slice(0, 10) ?? ""));
  return days.size === 1 && !days.has("") && rows.every((r) => !hasStatementData(r, cashbackIds));
}

/** Whether any row is off the card's current days, i.e. they were changed at some point. */
export function daysWereChanged(rows: DbCardStatement[], card: CardDays): boolean {
  const newest = latestClosedOf(rows, "9999-12-31");
  return (
    rows.some(
      (r) => r.statementCloseDate !== closeInMonth(r.statementCloseDate.slice(0, 7), card.statementDay)
    ) ||
    (newest != null &&
      newest.paymentDueDate !== paymentDueDate(newest.statementCloseDate, card.paymentDueDay))
  );
}

/**
 * The card's statements, one per calendar month, newest first, with blank ones moved to the
 * card's current days as described above. When a month has two rows: one with entered data
 * beats a blank one; of two blanks the original (created first) wins, or for a statement that
 * moves, the one already on the current day; of two filled in, the one created last, which is
 * the one the Cards page was showing.
 */
export function resolveStatements(
  rows: DbCardStatement[],
  card: CardDays,
  cashbackIds: ReadonlySet<string>
): DbCardStatement[] {
  const byMonth = new Map<string, DbCardStatement>();
  for (const row of rows) {
    const ym = row.statementCloseDate.slice(0, 7);
    const other = byMonth.get(ym);
    if (!other || beats(row, other, cashbackIds)) byMonth.set(ym, row);
  }
  const newestYm = [...byMonth.keys()].sort().at(-1);
  const unused = isUnusedBackfill(rows, cashbackIds);

  return [...byMonth]
    .map(([ym, row]) => {
      if ((ym !== newestYm && !unused) || hasStatementData(row, cashbackIds)) return row;
      const close = closeInMonth(ym, card.statementDay);
      const onDay = rows.find((r) => r.statementCloseDate === close) ?? row;
      return {
        ...onDay,
        statementCloseDate: close,
        paymentDueDate: paymentDueDate(close, card.paymentDueDay),
      };
    })
    .sort((a, b) => b.statementCloseDate.localeCompare(a.statementCloseDate));
}

function beats(
  a: DbCardStatement,
  b: DbCardStatement,
  cashbackIds: ReadonlySet<string>
): boolean {
  const aData = hasStatementData(a, cashbackIds);
  if (aData !== hasStatementData(b, cashbackIds)) return aData;
  const order =
    (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
    a.statementCloseDate.localeCompare(b.statementCloseDate);
  return aData ? order > 0 : order < 0;
}

/**
 * The cycle still open after `asOf`: from the day after the last recorded close to the next
 * close. Same as `openCycleBounds` unless the statement day was changed.
 */
export function openCycleFromRows(
  rows: DbCardStatement[],
  statementDay: number,
  asOf: string
): { cycleStart: string; cycleEnd: string; statementClose: string } {
  const latest = latestClosedOf(rows, asOf);
  if (latest) {
    const nextYm = shiftYm(latest.statementCloseDate.slice(0, 7), 1);
    const close =
      rows.find((r) => r.statementCloseDate.startsWith(nextYm))?.statementCloseDate ??
      closeInMonth(nextYm, statementDay);
    if (close > asOf) {
      return {
        cycleStart: addDaysYmd(latest.statementCloseDate, 1),
        cycleEnd: close,
        statementClose: close,
      };
    }
  }
  return openCycleBounds(statementDay, asOf);
}
