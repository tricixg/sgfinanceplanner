/**
 * Core FIRE formulas. Pure functions, rates as decimals (0.035 = 3.5%).
 *
 * Conventions used everywhere in lib/fire:
 *  - Simulations run month by month in NOMINAL dollars, using the effective monthly rate
 *    (1 + annual)^(1/12) − 1, so 12 monthly steps compound to exactly the annual rate.
 *  - "Real" (today's dollars) = nominal ÷ the cumulative inflation index. Inflation is applied in
 *    exactly one place — the index — so it is never counted twice.
 *  - Investment fees are a drag on the return: (1 + r)(1 − fee) − 1.
 */

/** Effective monthly rate equivalent to an annual rate. Safe for rates down to −100%. */
export function monthlyRate(annual: number): number {
  if (!Number.isFinite(annual)) return 0;
  return Math.pow(1 + Math.max(-0.9999, annual), 1 / 12) - 1;
}

/** Annual return after an annual percentage fee on the balance. */
export function netReturn(grossAnnual: number, feeAnnual: number): number {
  const fee = Number.isFinite(feeAnnual) ? Math.min(1, Math.max(0, feeAnnual)) : 0;
  return (1 + grossAnnual) * (1 - fee) - 1;
}

/** Fisher relation: the real return that a nominal return delivers after inflation. */
export function realReturn(nominalAnnual: number, inflationAnnual: number): number {
  return (1 + nominalAnnual) / (1 + inflationAnnual) - 1;
}

/**
 * FIRE number = annual retirement expenses ÷ withdrawal rate. Returns null when the withdrawal rate
 * is not positive (no finite answer); expenses at or below 0 give 0.
 */
export function fireNumber(annualExpenses: number, withdrawalRate: number): number | null {
  if (!(withdrawalRate > 0) || !Number.isFinite(withdrawalRate)) return null;
  if (!(annualExpenses > 0)) return 0;
  return annualExpenses / withdrawalRate;
}

/**
 * Coast FIRE: what you need invested TODAY so that, with no further contributions, it grows to
 * the FIRE number by the retirement age. Uses the real return because the FIRE number is in
 * today's dollars. Already at/after retirement age → the full FIRE number.
 */
export function coastFireNumber(
  fireNumberToday: number,
  realAnnualReturn: number,
  yearsToRetirement: number
): number {
  if (!(fireNumberToday > 0)) return 0;
  const years = Math.max(0, yearsToRetirement);
  const growth = Math.pow(1 + Math.max(-0.9999, realAnnualReturn), years);
  return growth > 0 ? fireNumberToday / growth : fireNumberToday;
}

/**
 * Barista FIRE: portfolio needed when part-time work covers part of the spending.
 * (expenses − part-time income) ÷ withdrawal rate, never below 0.
 */
export function baristaFireNumber(
  annualExpenses: number,
  annualPartTimeIncome: number,
  withdrawalRate: number
): number | null {
  const gap = Math.max(0, annualExpenses - Math.max(0, annualPartTimeIncome));
  return fireNumber(gap, withdrawalRate);
}

/** Progress towards a target as a 0+ ratio (may exceed 1). Null when there is no target. */
export function progressRatio(current: number, target: number | null): number | null {
  if (target == null || !(target > 0)) return null;
  return Math.max(0, current) / target;
}

/** Savings rate = (income − spending) ÷ income; null without income. */
export function savingsRate(income: number, spending: number): number | null {
  if (!(income > 0)) return null;
  return (income - Math.max(0, spending)) / income;
}

/** Value after `years` of inflation — today's dollars to nominal. */
export function inflate(amountToday: number, inflationAnnual: number, years: number): number {
  return amountToday * Math.pow(1 + inflationAnnual, Math.max(0, years));
}

/** Nominal back to today's dollars. */
export function deflate(nominal: number, inflationAnnual: number, years: number): number {
  const idx = Math.pow(1 + inflationAnnual, Math.max(0, years));
  return idx > 0 ? nominal / idx : nominal;
}

/** Withdrawal-rate comparison rows for the calculator (3%, 3.5%, 4% and a custom rate). */
export function withdrawalRateTable(
  annualExpenses: number,
  customRate: number
): { rate: number; fireNumber: number | null; custom: boolean }[] {
  const base = [0.03, 0.035, 0.04];
  const rows = base.map((rate) => ({ rate, fireNumber: fireNumber(annualExpenses, rate), custom: false }));
  if (!base.some((b) => Math.abs(b - customRate) < 1e-9)) {
    rows.push({ rate: customRate, fireNumber: fireNumber(annualExpenses, customRate), custom: true });
  }
  return rows.sort((a, b) => a.rate - b.rate);
}
