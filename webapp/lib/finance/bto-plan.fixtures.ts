import type { BtoPlannerPrefs } from "@/lib/types";
import { normalizeBtoPlannerPrefs } from "./bto";
import type { BtoPlanSources } from "./bto-plan";

/** Test fixtures: a made-up plan (no real person's flat), shared by BTO and FIRE tests. */
export const BTO_FIXTURE_TODAY = "2026-12-07";

export function samplePrefs(patch: Partial<BtoPlannerPrefs> = {}): BtoPlannerPrefs {
  return normalizeBtoPlannerPrefs(
    {
      projectName: "Test Grove",
      price: 810_000,
      applicationYm: "2026-06",
      yrsToKeys: 4,
      tSal: 7_000,
      pSal: 6_000,
      pOA: 40_000,
      bookingDateActual: "2026-10-20",
      ...patch,
    },
    { monthlySal: 7_000, oa: 60_000 }
  );
}

export function sampleSources(patch: Partial<BtoPlanSources> = {}): BtoPlanSources {
  return {
    prefs: samplePrefs(),
    selfOA: 60_000,
    partnerOALive: null,
    contribOA: { self: null, partner: null },
    dateOfBirth: "1994-03-15",
    loans: [],
    otherLoans: [],
    payments: [],
    todayYmd: BTO_FIXTURE_TODAY,
    ...patch,
  };
}

