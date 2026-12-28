import { quarterEnd, type MonthIndex } from "@/lib/miles/months";

export type MilesProgram = "krisflyer" | "dbs_womans_world" | "dbs_altitude" | "uob";
export type CardProgram = Exclude<MilesProgram, "krisflyer">;
/** Points that convert together: every DBS card counts towards one block; UOB cards already share one balance. */
export type CardPool = "dbs" | "uob";
/** What a logged conversion drew from: a pool, or a single DBS card (logged before migration 108). */
export type ConversionSource = CardProgram | CardPool;
/** Series of the redemption chart. */
export type MilesSeries = "krisflyer" | CardPool;

export type ProgramRule = {
  key: MilesProgram;
  name: string;
  short: string;
  /** Unit shown next to amounts. */
  unit: string;
  /** KrisFlyer miles per point (1 for KrisFlyer itself). */
  ratio: number;
  /** Smallest conversion, in points (0 = not convertible). */
  block: number;
  /** Fee per conversion, S$. */
  fee: number;
  /** Plain-language validity rule. */
  rule: string;
  /** Lots are grouped by calendar quarter (shown as "Oct–Dec 2026"). */
  quarterly: boolean;
  /** Expiry month for points earned in `earned`; null = never expires. */
  expiryFor: ((earned: MonthIndex) => MonthIndex) | null;
};

/**
 * Programme rules (checked Nov 2026; DBS and UOB published terms).
 * Mirrored in supabase/migrations/108_miles_dbs_pooled_conversion.sql (private.miles_card_rule).
 */
export const MILES_PROGRAMS: Record<MilesProgram, ProgramRule> = {
  krisflyer: {
    key: "krisflyer",
    name: "KrisFlyer",
    short: "KrisFlyer",
    unit: "miles",
    ratio: 1,
    block: 0,
    fee: 0,
    rule: "Expires 3 years from the month earned",
    quarterly: false,
    expiryFor: (e) => e + 36,
  },
  dbs_womans_world: {
    key: "dbs_womans_world",
    name: "DBS Woman’s World",
    short: "Woman’s World",
    unit: "DBS pts",
    ratio: 2,
    block: 5000,
    fee: 27.25,
    rule: "Expires 1 year after the quarter earned",
    quarterly: true,
    expiryFor: (e) => quarterEnd(e) + 12,
  },
  dbs_altitude: {
    key: "dbs_altitude",
    name: "DBS Altitude",
    short: "Altitude",
    unit: "DBS pts",
    ratio: 2,
    block: 5000,
    fee: 27.25,
    rule: "No expiry",
    quarterly: false,
    expiryFor: null,
  },
  uob: {
    key: "uob",
    name: "UOB UNI$",
    short: "UOB",
    unit: "UNI$",
    ratio: 2,
    block: 5000,
    fee: 27,
    rule: "Expires 2 years after the quarter earned",
    quarterly: true,
    expiryFor: (e) => quarterEnd(e) + 24,
  },
};

/** Display order. Also the stacking order of the charts (colour-checked in this order). */
export const PROGRAM_ORDER: MilesProgram[] = ["krisflyer", "dbs_womans_world", "dbs_altitude", "uob"];
export const CARD_PROGRAMS: CardProgram[] = ["dbs_womans_world", "dbs_altitude", "uob"];

export type PoolRule = Pick<ProgramRule, "name" | "short" | "unit" | "ratio" | "block" | "fee"> & {
  key: CardPool;
  cards: CardProgram[];
};

/** Conversion blocks and fees apply to a pool, not to each card. */
export const CARD_POOLS: Record<CardPool, PoolRule> = {
  dbs: {
    key: "dbs",
    name: "DBS points",
    short: "DBS",
    unit: "DBS pts",
    ratio: 2,
    block: 5000,
    fee: 27.25,
    cards: ["dbs_womans_world", "dbs_altitude"],
  },
  uob: { ...MILES_PROGRAMS.uob, key: "uob", cards: ["uob"] },
};
export const POOL_ORDER: CardPool[] = ["dbs", "uob"];
/** Stacking order of the redemption chart. */
export const SERIES_ORDER: MilesSeries[] = ["krisflyer", ...POOL_ORDER];

/** The pool a card, or a logged conversion, belongs to. */
export const poolOf = (p: ConversionSource): CardPool => (p === "uob" ? "uob" : "dbs");

/** Display names for a programme or pool. */
export const sourceInfo = (p: MilesProgram | CardPool): Pick<ProgramRule, "name" | "short" | "unit"> =>
  p === "dbs" ? CARD_POOLS.dbs : MILES_PROGRAMS[p];

/** KrisFlyer miles from converting a pool's points in whole blocks. */
export function convertibleMiles(pool: CardPool, points: number): number {
  const p = CARD_POOLS[pool];
  return Math.floor(points / p.block) * p.block * p.ratio;
}

export function isMilesProgram(v: unknown): v is MilesProgram {
  return typeof v === "string" && v in MILES_PROGRAMS;
}

export function isCardProgram(v: unknown): v is CardProgram {
  return isMilesProgram(v) && v !== "krisflyer";
}

export function isConversionSource(v: unknown): v is ConversionSource {
  return v === "dbs" || isCardProgram(v);
}

/** CSS colour token for a programme's or pool's chart series. */
export const programColor = (p: MilesProgram | CardPool): string => `var(--miles-${p.replace(/_/g, "-")})`;
