import { jobDate, paymentStatus } from "@/lib/content/calc";
import type { CommissionWeek, ContentJob, ContentPayout } from "@/lib/content/types";

/** Money received, SGD. */
export type Earning = {
  date: string;
  amount: number;
  source: "jobs" | "commission";
  /** Null for commission, and for a payout with no jobs left on it. */
  job: ContentJob | null;
};

const cents = (n: number) => Math.round(n * 100);

export function sumEarnings(list: Earning[]): number {
  return list.reduce((s, e) => s + cents(e.amount), 0) / 100;
}

/** Split a payout over its jobs by fee, or evenly when the fees can't be compared. */
function splitPayout(payout: ContentPayout, jobs: ContentJob[]): Earning[] {
  const base = { date: payout.receivedOn, source: "jobs" as const };
  if (!jobs.length) return [{ ...base, amount: payout.amount, job: null }];
  const comparable = jobs.every((j) => j.fee && j.currency === jobs[0]!.currency);
  const weights = jobs.map((j) => (comparable ? j.fee! : 1));
  const all = weights.reduce((s, w) => s + w, 0);
  let left = cents(payout.amount);
  return jobs.map((job, i) => {
    // The last job takes the rounding difference, so the parts always add up.
    const part = i === jobs.length - 1 ? left : Math.round((cents(payout.amount) * weights[i]!) / all);
    left -= part;
    return { ...base, amount: part / 100, job };
  });
}

/**
 * Everything received: payouts at what reached the account, S$ jobs marked as already paid at
 * their fee, and paid commission weeks. A job without a payout is dated by its payment date,
 * else its own date. Cancelled and barter jobs never count.
 */
export function listEarnings(
  jobs: ContentJob[],
  payouts: ContentPayout[],
  commissions: CommissionWeek[]
): Earning[] {
  return [
    ...payouts.flatMap((p) =>
      splitPayout(
        p,
        jobs.filter((j) => j.payoutId === p.id)
      )
    ),
    ...jobs
      .filter((j) => !j.payoutId && j.currency === "SGD" && j.fee && paymentStatus(j) === "received")
      .map((job) => ({
        date: job.paymentOn ?? jobDate(job),
        amount: job.fee!,
        source: "jobs" as const,
        job,
      })),
    ...commissions
      .filter((c) => c.receivedOn)
      .map((c) => ({ date: c.receivedOn!, amount: c.amount, source: "commission" as const, job: null })),
  ];
}

export type EarningsPoint = { key: string; jobs: number; commission: number };

/** Every month of `year`, or every year from the first earning to `today` when null. */
export function earningsSeries(list: Earning[], year: string | null, today: string): EarningsPoint[] {
  let keys: string[];
  if (year) {
    keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  } else {
    const years = [today, ...list.map((e) => e.date)].map((d) => Number(d.slice(0, 4)));
    const first = Math.min(...years);
    keys = Array.from({ length: Math.max(...years) - first + 1 }, (_, i) => String(first + i));
  }
  return keys.map((key) => {
    const inKey = list.filter((e) => e.date.startsWith(key));
    return {
      key,
      jobs: sumEarnings(inKey.filter((e) => e.source === "jobs")),
      commission: sumEarnings(inKey.filter((e) => e.source === "commission")),
    };
  });
}

/** Years with earnings, newest first; always includes this year. */
export function earningsYears(list: Earning[], today: string): string[] {
  return [...new Set([today, ...list.map((e) => e.date)].map((d) => d.slice(0, 4)))].sort().reverse();
}

/** Job earnings per brand, largest first. */
export function earningsByBrand(list: Earning[]): { brand: string; total: number }[] {
  const groups = new Map<string, { brand: string; earnings: Earning[] }>();
  for (const e of list) {
    if (e.source !== "jobs") continue;
    const brand = e.job ? e.job.brand || e.job.name : "No job linked";
    const group = groups.get(brand.toLowerCase()) ?? { brand, earnings: [] };
    group.earnings.push(e);
    groups.set(brand.toLowerCase(), group);
  }
  return [...groups.values()]
    .map((g) => ({ brand: g.brand, total: sumEarnings(g.earnings) }))
    .sort((a, b) => b.total - a.total || a.brand.localeCompare(b.brand));
}
