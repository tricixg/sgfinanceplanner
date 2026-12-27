import type { DbCardStatement } from "./mappers";
import { latestClosedOf } from "./latest";
import { shiftYm } from "./timeline";

/**
 * Month (YYYY-MM) of the current statement batch: the latest month in which any card's
 * statement has closed. All cards move to a new month together.
 */
export function currentBatchMonth(rowsByCard: DbCardStatement[][], today: string): string {
  const latest = latestClosedOf(rowsByCard.flat(), today);
  return (latest?.statementCloseDate ?? today).slice(0, 7);
}

/** A card's statement in the batch `batchOffset` months before `batchYm`. */
export function findStatementForBatchOffset(
  rows: DbCardStatement[],
  batchYm: string,
  batchOffset: number
): DbCardStatement | undefined {
  const ym = shiftYm(batchYm, -batchOffset);
  return rows.find((r) => r.statementCloseDate.startsWith(ym));
}

export function canViewOlderStatementBatch(
  rowsByCard: DbCardStatement[][],
  batchYm: string,
  batchOffset: number
): boolean {
  return rowsByCard.some((rows) =>
    Boolean(findStatementForBatchOffset(rows, batchYm, batchOffset + 1))
  );
}
