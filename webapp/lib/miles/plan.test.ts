import { describe, expect, it } from "vitest";
import {
  expiryDateLabel,
  monthFromYmd,
  monthIndex,
  monthLabel,
  monthToYmd,
  quarterEnd,
  quarterLabel,
} from "@/lib/miles/months";
import { MILES_PROGRAMS, convertibleMiles, type MilesProgram } from "@/lib/miles/programs";
import {
  averageMonthlyEarn,
  balancesAt,
  buildTodos,
  flightInsights,
  poolSplit,
  poolSummary,
  simulateMiles,
  uobBalancePreview,
} from "@/lib/miles/plan";
import type { MilesLot } from "@/lib/miles/types";

const M = monthIndex;
const NOW = M(2026, 11);
const END = M(2030, 3);

let seq = 0;
function lot(program: MilesProgram, amount: number, earned: number | null, expiry?: number | null, extra: Partial<MilesLot> = {}): MilesLot {
  const rule = MILES_PROGRAMS[program];
  return {
    id: `lot-${++seq}`,
    program,
    earnedMonth: earned,
    expiryMonth: expiry !== undefined ? expiry : earned !== null && rule.expiryFor ? rule.expiryFor(earned) : null,
    amount,
    used: 0,
    source: "earned",
    convertedFrom: null,
    note: "",
    loggedOn: null,
    ...extra,
  };
}

/** Example balances in round numbers, as of Nov 2026. */
function sampleLots(): MilesLot[] {
  return [
    lot("krisflyer", 1300, M(2025, 10)),
    lot("krisflyer", 50, M(2025, 12)),
    lot("krisflyer", 100, M(2026, 1)),
    lot("krisflyer", 150, M(2026, 2)),
    lot("krisflyer", 1000, M(2026, 7)),
    lot("krisflyer", 17000, M(2026, 9)),
    lot("dbs_womans_world", 2000, M(2025, 10)),
    lot("dbs_womans_world", 4700, M(2026, 1)),
    lot("dbs_womans_world", 900, M(2026, 4)),
    lot("dbs_womans_world", 4900, M(2026, 7), undefined, { id: "ww-sep27" }),
    lot("dbs_womans_world", 300, M(2026, 10)),
    lot("uob", 1500, M(2026, 7)),
    lot("uob", 3000, M(2026, 10)),
    lot("dbs_altitude", 17500, M(2026, 11)),
  ];
}

describe("months", () => {
  it("round-trips database dates and labels expiry as the last day", () => {
    expect(monthFromYmd("2026-11-01")).toBe(NOW);
    expect(monthToYmd(M(2029, 2))).toBe("2029-02-01");
    expect(expiryDateLabel(M(2029, 2))).toBe("28 Feb 2029");
    expect(monthLabel(NOW)).toBe("Nov 2026");
    expect(quarterLabel(M(2026, 11))).toBe("Oct–Dec 2026");
    expect(quarterEnd(M(2026, 7))).toBe(M(2026, 9));
  });

  it("applies each programme's expiry rule", () => {
    expect(MILES_PROGRAMS.krisflyer.expiryFor!(M(2025, 10))).toBe(M(2028, 10));
    expect(MILES_PROGRAMS.dbs_womans_world.expiryFor!(M(2025, 10))).toBe(M(2026, 12));
    expect(MILES_PROGRAMS.uob.expiryFor!(M(2026, 8))).toBe(M(2028, 9));
    expect(MILES_PROGRAMS.dbs_altitude.expiryFor).toBeNull();
    expect(convertibleMiles("uob", 4500)).toBe(0);
    expect(convertibleMiles("dbs", 17500)).toBe(30000);
  });
});

describe("simulateMiles with the sample balances", () => {
  const lots = sampleLots();
  const plan = simulateMiles(lots, { now: NOW, end: END, plan: true });
  const base = simulateMiles(lots, { now: NOW, end: END, plan: false });

  it("counts KrisFlyer miles plus whole card blocks as ready to redeem", () => {
    expect(balancesAt(lots, NOW)).toEqual({ krisflyer: 19600, dbs_womans_world: 12800, dbs_altitude: 17500, uob: 4500 });
    // 12,800 + 17,500 DBS points make 6 blocks together (5 if each card counted alone).
    expect(plan.months[0].total).toBe(79600);
    expect(plan.months[0].bySeries).toEqual({ krisflyer: 19600, dbs: 60000, uob: 0 });
  });

  it("converts Woman's World in Dec 2026, then tops up the rest with Altitude before it expires", () => {
    const todos = buildTodos(plan, lots, NOW);
    expect(todos[0]).toEqual({
      kind: "convert", month: M(2026, 12), pool: "dbs",
      points: 10000, parts: { dbs_womans_world: 10000 }, miles: 20000, fee: 27.25, due: 2000, newExpiry: M(2029, 12),
    });
    expect(todos[1]).toEqual({
      kind: "convert", month: M(2027, 9), pool: "dbs",
      points: 5000, parts: { dbs_womans_world: 2800, dbs_altitude: 2200 }, miles: 10000, fee: 27.25, due: 2500, newExpiry: M(2030, 9),
    });
    expect(todos.filter((t) => t.kind === "short" && t.pool === "dbs")).toEqual([]);
    expect(todos).toContainEqual({ kind: "short", month: M(2028, 9), pool: "uob", need: 500, atRisk: 1500, leftover: 4500 });
    expect(todos).toContainEqual({ kind: "kfExpiry", month: M(2028, 10), amount: 1300 });
    expect(todos.at(-1)).toEqual({ kind: "hold", program: "dbs_altitude", balance: 17500, topUp: 2200, blocks: 3, leftover: 300 });
    expect(plan.fates["ww-sep27"]).toEqual({
      converted: 4900, steps: [{ month: M(2026, 12), points: 2400 }, { month: M(2027, 9), points: 2500 }], remaining: 0,
    });
  });

  it("finds the peak, the target window and what never converting costs", () => {
    const ins = flightInsights(plan, base, 46000);
    expect(ins.peak).toBe(79600);
    expect([ins.peakFrom, ins.peakTo, ins.firstDrop]).toEqual([NOW, M(2028, 10), M(2028, 11)]);
    expect(ins.target).toEqual({ from: NOW, to: M(2029, 12), openEnded: false });
    expect(ins.neverConvertGap).toEqual({ miles: 30000, month: M(2027, 10), lossesFrom: M(2027, 1) });
    expect(flightInsights(plan, base, 200000).targetShortBy).toBe(200000 - 79600);
  });

  it("summarises each pool's next block", () => {
    expect(poolSummary("dbs", plan, lots, NOW)).toMatchObject({
      balance: 30300, convertibleMiles: 60000, action: { kind: "convertBy", month: M(2026, 12) },
      remainder: 300, short: 4700, deadline: null,
      cards: [{ program: "dbs_womans_world", balance: 12800 }, { program: "dbs_altitude", balance: 17500 }],
    });
    expect(poolSummary("uob", plan, lots, NOW)).toMatchObject({
      action: { kind: "reachBlock" }, short: 500, deadline: { month: M(2028, 9), atRisk: 1500 },
    });
    const altitudeOnly = lots.filter((l) => l.program === "dbs_altitude");
    const altPlan = simulateMiles(altitudeOnly, { now: NOW, end: END, plan: true });
    expect(poolSummary("dbs", altPlan, altitudeOnly, NOW)).toMatchObject({
      action: { kind: "whenBooking" }, short: 2500, deadline: null, convertibleMiles: 30000,
    });
  });

  it("flags DBS points only when both cards together fall short of a block", () => {
    const run = (altitude: number) =>
      simulateMiles([lot("dbs_womans_world", 2800, M(2026, 7)), lot("dbs_altitude", altitude, NOW)], { now: NOW, end: END, plan: true })
        .events.filter((e) => e.type !== "expire");
    expect(run(1700)).toEqual([{ type: "short", month: M(2027, 9), pool: "dbs", atRisk: 2800, need: 500, leftover: 4500 }]);
    expect(run(2200)).toMatchObject([{ type: "convert", points: 5000, parts: { dbs_womans_world: 2800, dbs_altitude: 2200 } }]);
  });

  it("charts conversions logged per card or pooled as DBS", () => {
    const kf = [
      lot("krisflyer", 10000, NOW, undefined, { source: "conversion", convertedFrom: "dbs" }),
      lot("krisflyer", 20000, NOW, undefined, { source: "conversion", convertedFrom: "dbs_altitude" }),
    ];
    expect(simulateMiles(kf, { now: NOW, end: NOW, plan: true }).months[0].bySeries).toEqual({ krisflyer: 0, dbs: 30000, uob: 0 });
  });

  it("projected earning lets the leftover Woman's World points make a block without Altitude", () => {
    const earning = simulateMiles(lots.filter((l) => l.program !== "dbs_altitude"), { now: NOW, end: END, plan: true, earnPerMonth: { dbs_womans_world: 900 } });
    expect(earning.events.find((e) => e.type === "short" && e.pool === "dbs")).toBeUndefined();
  });
});

describe("logging helpers", () => {
  const lots = sampleLots();

  it("splits a DBS conversion soonest-expiring first, so Altitude goes last", () => {
    expect(poolSplit(lots, "dbs", NOW, 15000)).toEqual([
      { program: "dbs_womans_world", points: 12800 },
      { program: "dbs_altitude", points: 2200 },
    ]);
    expect(poolSplit(lots, "dbs", NOW, 5000)).toEqual([{ program: "dbs_womans_world", points: 5000 }]);
  });

  it("dates a UOB balance increase to this quarter", () => {
    expect(uobBalancePreview(lots, 5200, NOW)).toEqual({ tracked: 4500, delta: 700, quarterFrom: M(2026, 10), expiry: M(2028, 12) });
  });

  it("averages the last 12 months of logged points", () => {
    expect(averageMonthlyEarn(lots, "dbs_womans_world", NOW)).toBe(900);
    expect(averageMonthlyEarn(lots, "uob", NOW)).toBe(380);
  });

  it("ignores used and expired points", () => {
    const used = [{ ...lots[0], used: 300 }, lot("krisflyer", 500, M(2023, 1))];
    expect(balancesAt(used, NOW).krisflyer).toBe(1000);
  });
});
