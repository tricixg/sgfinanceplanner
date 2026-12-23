import type { CommissionWeek } from "@/lib/content/types";

export type CommissionStatus = "pending" | "paid" | "unlinked";

export function sumCommission(weeks: CommissionWeek[]): number {
  return weeks.reduce((s, w) => s + Math.round(w.amount * 100), 0) / 100;
}

/** "unlinked": Shopee paid it, but no deposit in the app matches it yet. */
export function commissionStatus(w: CommissionWeek): CommissionStatus {
  if (w.savingsTransactionId) return "paid";
  return w.receivedOn ? "unlinked" : "pending";
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week `ymd` falls in. */
export function weekStartOf(ymd: string): string {
  return addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export type CommissionPoint = { key: string; total: number; weeks: CommissionWeek[] };

/**
 * One point per week (or month the week starts in) up to today, with zeroes for periods
 * without commission so gaps show. Starts at the first logged period, `limit` points at most.
 */
export function commissionSeries(
  weeks: CommissionWeek[],
  by: "week" | "month",
  today: string,
  limit: number
): CommissionPoint[] {
  if (!weeks.length) return [];
  const keyOf = (w: CommissionWeek) => (by === "week" ? w.weekStart : w.weekStart.slice(0, 7));
  const groups = new Map<string, CommissionWeek[]>();
  for (const w of weeks) groups.set(keyOf(w), [...(groups.get(keyOf(w)) ?? []), w]);
  const logged = [...groups.keys()].sort();
  const now = by === "week" ? weekStartOf(today) : today.slice(0, 7);
  const last = logged.at(-1)! > now ? logged.at(-1)! : now;
  const keys: string[] = [];
  for (let k = last; k >= logged[0]! && keys.length < limit; ) {
    keys.unshift(k);
    k = by === "week" ? addDays(k, -7) : addDays(`${k}-01`, -1).slice(0, 7);
  }
  return keys.map((key) => {
    const list = groups.get(key) ?? [];
    return { key, total: sumCommission(list), weeks: list };
  });
}
