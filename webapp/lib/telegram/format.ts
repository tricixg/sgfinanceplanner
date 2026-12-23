import { fmt2 } from "@/lib/finance/helpers";

export function fmtMoney(n: number): string {
  return fmt2(n);
}

/**
 * Plain decimals, with commas only as thousands separators. "12,50" is refused
 * rather than read as 1250.
 */
function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/^\$\s*/, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/.test(cleaned) || !/\d/.test(cleaned)) return null;
  return Number(cleaned.replace(/,/g, ""));
}

export function parsePositiveAmount(text: string): number | null {
  const n = parseNumber(text);
  if (n == null || n <= 0) return null;
  return n;
}

/** Hours played — zero allowed; rejects negative or non-numeric. */
export function parseNonNegativeHours(text: string): number | null {
  return parseNonNegativeAmount(text);
}

/** Amounts that may be zero (e.g. blinds). */
export function parseNonNegativeAmount(text: string): number | null {
  const n = parseNumber(text);
  if (n == null || n < 0) return null;
  return n;
}

/** Whole number ≥ 1 (e.g. tournament place, field size). */
export function parsePositiveInt(text: string): number | null {
  const n = parseNumber(text);
  if (n == null || n < 1) return null;
  return Math.round(n);
}

export function truncateLabel(label: string, max = 28): string {
  if (label.length <= max) return label;
  return `${label.slice(0, max - 1)}…`;
}
