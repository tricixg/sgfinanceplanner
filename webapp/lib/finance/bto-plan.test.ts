import { describe, expect, it } from "vitest";
import {
  BTO_DEFAULT_MOP_YEARS,
  btoLoanTerms,
  btoMopEndYmd,
  splitSharedBtoFields,
  computeBTO,
  resolveBTOMilestoneDates,
  resolveBTOMonthOffsets,
  resolveBtoOAMonthly,
} from "./bto";
import { btoLoanSchedule, resolveBtoPlan } from "./bto-plan";
import { BTO_FIXTURE_TODAY, samplePrefs, sampleSources } from "./bto-plan.fixtures";
import { cpfAgeForMonth } from "./cpf";
import { totalLoanLoadForMonth } from "./loanLoad";

const TODAY = BTO_FIXTURE_TODAY;

describe("resolveBtoPlan", () => {
  it("gives exactly what the BTO tab computed by hand before the refactor", () => {
    const src = sampleSources();
    const p = src.prefs;
    const offsets = resolveBTOMonthOffsets(p, TODAY);
    const keysYm = resolveBTOMilestoneDates(p).keysYmd.slice(0, 7);
    const terms = btoLoanTerms(p, { otherDebtMonthly: totalLoanLoadForMonth([], [], keysYm) });
    const oa = resolveBtoOAMonthly(p, { self: null, partner: null }, cpfAgeForMonth("1994-03-15", "2026-12"));
    const byHand = computeBTO({
      price: p.price,
      rate: terms.rate,
      tenure: terms.tenure,
      optionFee: p.optionFee,
      legalFee: p.legalFee,
      staggered: p.staggered,
      maxLoanEligible: terms.maxLoanEligible,
      minCashPct: terms.minCashPct,
      schemes: p.schemes,
      tSal: p.tSal,
      pSal: p.pSal,
      pOA: p.pOA,
      tOA: 60_000,
      tOAMonthly: oa.tOAMonthly,
      pOAMonthly: oa.pOAMonthly,
      ...offsets,
      todayYm: "2026-12",
      alreadyPaidAFL: 0,
      alreadyPaidKC: 0,
    });
    expect(resolveBtoPlan(src).result).toEqual(byHand);
  });

  it("splits each CPF draw between you and your partner and the parts add up", () => {
    const { result: b } = resolveBtoPlan(sampleSources());
    expect(b.cpfUsedAFL).toBeGreaterThan(0);
    expect(b.cpfUsedAFLSelf).toBeGreaterThan(0);
    expect(b.cpfUsedAFLSelf).toBeLessThan(b.cpfUsedAFL);
    expect(b.cpfUsedKCSelf).toBeLessThanOrEqual(b.cpfUsedKC + 1e-9);
    // With no partner OA at all, every dollar drawn is yours.
    const solo = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ pOA: 0, pSal: 0 }) })).result;
    expect(solo.cpfUsedAFLSelf).toBeCloseTo(solo.cpfUsedAFL, 6);
    expect(solo.cpfUsedKCSelf).toBeCloseTo(solo.cpfUsedKC, 6);
  });

  it("uses the partner's live OA when the household is linked", () => {
    const live = resolveBtoPlan(sampleSources({ partnerOALive: 90_000 }));
    expect(live.partnerOA).toBe(90_000);
    expect(live.inputs.pOA).toBe(90_000);
  });

  it("reacts to every planner input the FIRE planner depends on", () => {
    const base = resolveBtoPlan(sampleSources()).result;
    const dearer = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ price: 850_000 }) })).result;
    expect(dearer.loan).toBeGreaterThan(base.loan);
    expect(dearer.mortgage).toBeGreaterThan(base.mortgage);
    const longer = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ tenure: 30 }) })).result;
    expect(longer.mortgage).toBeLessThan(base.mortgage);
    const pricier = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ rate: 3.5 }) })).result;
    expect(pricier.mortgage).toBeGreaterThan(base.mortgage);
    const staggered = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ staggered: true }) })).result;
    expect(staggered.dpAFL).toBeLessThan(base.dpAFL);
    const grant = resolveBtoPlan(
      sampleSources({ prefs: samplePrefs({ schemes: { ehg: { enabled: true, amountOverride: 30_000 } } }) })
    ).result;
    expect(grant.totalGrants).toBe(30_000);
    expect(grant.totalCash + grant.totalCpf).toBeLessThan(base.totalCash + base.totalCpf);
    const later = resolveBtoPlan(sampleSources({ prefs: samplePrefs({ yrsToKeys: 5 }) }));
    expect(later.offsets.kcOffsetMonths).toBe(resolveBtoPlan(sampleSources()).offsets.kcOffsetMonths + 12);
  });
});

describe("btoLoanSchedule", () => {
  it("matches computeBTO's instalment and amortises to zero", () => {
    const { result: b, loanTerms } = resolveBtoPlan(sampleSources());
    const s = btoLoanSchedule(b.loan, loanTerms.rate, loanTerms.tenure);
    expect(s.instalment).toBeCloseTo(b.mortgage, 6);
    expect(s.balanceAfter(0)).toBeCloseTo(b.loan, 6);
    expect(s.balanceAfter(s.months)).toBe(0);
    expect(s.balanceAfter(120)).toBeLessThan(b.loan);
    expect(s.totalInterest).toBeCloseTo(s.instalment * s.months - b.loan, 4);
  });

  it("handles a zero rate and a zero loan", () => {
    const flat = btoLoanSchedule(120_000, 0, 10);
    expect(flat.instalment).toBe(1_000);
    expect(flat.balanceAfter(60)).toBe(60_000);
    expect(flat.totalInterest).toBe(0);
    expect(btoLoanSchedule(0, 2.6, 25).balanceAfter(10)).toBe(0);
  });
});

describe("minimum occupation period", () => {
  it("defaults to 10 years, keeps 5, clamps nonsense, and is shared with the household", () => {
    expect(samplePrefs().mopYears).toBe(BTO_DEFAULT_MOP_YEARS);
    expect(BTO_DEFAULT_MOP_YEARS).toBe(10);
    expect(samplePrefs({ mopYears: 5 }).mopYears).toBe(5);
    expect(samplePrefs({ mopYears: -3 }).mopYears).toBe(0);
    expect(samplePrefs({ mopYears: 99 }).mopYears).toBe(15);
    expect(splitSharedBtoFields(samplePrefs({ mopYears: 5 })).mopYears).toBe(5);
  });

  it("ends MOP years after key collection", () => {
    expect(btoMopEndYmd("2030-06-15", 10)).toBe("2040-06-15");
    expect(btoMopEndYmd("2030-06-15", 5)).toBe("2035-06-15");
    const plan = resolveBtoPlan(sampleSources());
    expect(btoMopEndYmd(plan.milestones.keysYmd, plan.prefs.mopYears).slice(0, 4)).toBe(
      String(Number(plan.milestones.keysYmd.slice(0, 4)) + 10)
    );
  });
});
