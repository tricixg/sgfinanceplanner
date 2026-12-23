import type { BenefitInput } from "@/lib/benefits/types";

/**
 * Swap the row at `index` with the nearest row above (-1) or below (1) that has
 * the same archived state, so a move always shows even when hidden rows sit
 * in between. Returns the same list when there is nowhere to go.
 */
export function moveBenefit(
  rows: BenefitInput[],
  index: number,
  direction: -1 | 1
): BenefitInput[] {
  const row = rows[index];
  if (!row) return rows;
  let target = index + direction;
  while (rows[target] && Boolean(rows[target].hidden) !== Boolean(row.hidden)) {
    target += direction;
  }
  if (!rows[target]) return rows;
  const next = [...rows];
  next[index] = rows[target];
  next[target] = row;
  return next;
}

/** Make each row's saved position match where it sits in the list. */
export function withListOrder(rows: BenefitInput[]): BenefitInput[] {
  return rows.map((b, i) => ({ ...b, sortOrder: i }));
}
