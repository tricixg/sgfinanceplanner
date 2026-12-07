import { describe, expect, it } from "vitest";
import { resolveBtoPlan, type BtoPlanSources } from "@/lib/finance/bto-plan";
import { BTO_FIXTURE_TODAY, samplePrefs, sampleSources } from "@/lib/finance/bto-plan.fixtures";
import type { BtoPaymentRow } from "@/lib/finance/bto-reconcile";
import type { BtoPlannerPrefs } from "@/lib/types";
import { compareBtoPrices, defaultScenarioPrices, fireAgeOf } from "./bto-scenarios";
import { runFireEngine, type FireEngineInput } from "./engine";
import { buildExpenseLines } from "./expenses";
import { autoHousingShare, buildFireHousing, cpfUsedBefore } from "./housing";
import { defaultFirePlan, defaultHousingSettings, type FireHousingSettings, type FirePlan } from "./plan";
import { FIRE_SAMPLE } from "./snapshot";

const AGE = 32.7;

function settings(patch: Partial<FireHousingSettings> = {}): FireHousingSettings {
  return { ...defaultHousingSettings(), ...patch };
}

function housingFor(src: BtoPlanSources = sampleSources(), patch: Partial<FireHousingSettings> = {}) {
  const plan = resolveBtoPlan(src);
  return { plan, h: buildFireHousing(plan, settings(patch), { ageNow: AGE, planningAge: 95, inflation: 0.025 }) };
}

function engineInput(planPatch: Partial<FirePlan> = {}): Omit<FireEngineInput, "housing"> {
  const plan = { ...defaultFirePlan(), retirementAge: 50, ...planPatch };
  return {
    plan,
    ageNow: AGE,
    cohortYear: 2049,
    todayYmd: BTO_FIXTURE_TODAY,
    accessibleNow: 150_000,
    monthlyContribution: 2_500,
    monthlySalary: 7_000,
    cpf: { oa: 60_000, sa: 35_000, ma: 30_000 },
    expenseLines: buildExpenseLines(FIRE_SAMPLE.categories, plan),
  };
}

/** Full chain: BTO planner settings → BTO planner → FIRE housing → FIRE engine. */
function fireWith(prefs: Partial<BtoPlannerPrefs> = {}, hs: Partial<FireHousingSettings> = {}, planPatch: Partial<FirePlan> = {}) {
  const base = engineInput(planPatch);
  const { h, plan } = housingFor(sampleSources({ prefs: samplePrefs(prefs) }), hs);
  return { h, plan, r: runFireEngine({ ...base, housing: h }) };
}

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

describe("buildFireHousing", () => {
  const { plan, h } = housingFor();
  const b = plan.result;

  it("takes every bill and the CPF/cash split from the BTO planner", () => {
    expect(h.household.downpayment).toBe(b.dpTotal);
    expect(h.household.loan).toBe(b.loan);
    expect(h.household.mortgage).toBe(b.mortgage);
    expect(h.household.cashTotal).toBe(b.totalCash);
    expect(h.household.cpfTotal).toBe(b.totalCpf);
    expect(h.you.cpfUpfront).toBeCloseTo(b.cpfUsedAFLSelf + b.cpfUsedKCSelf, 6);
    // Booking is already done in the fixture, so the option fee isn't charged again.
    expect(h.you.cashUpfront).toBeCloseTo(h.share * (b.cashAFL + b.cashKC), 6);
  });

  it("places payments at the BTO planner's milestone months", () => {
    const afl = h.events.find((e) => e.key === "afl")!;
    const keys = h.events.find((e) => e.key === "keys")!;
    expect(afl.month).toBe(plan.offsets.aflOffsetMonths);
    expect(keys.month).toBe(plan.offsets.kcOffsetMonths);
    expect(h.schedule.oaDraws[afl.month]).toBeCloseTo(b.cpfUsedAFLSelf, 6);
    expect(h.months.firstInstalment).toBe(plan.offsets.kcOffsetMonths + 1);
    // Nothing housing-related happens before AFL besides what the plan says.
    expect(h.schedule.recurring.slice(0, plan.offsets.kcOffsetMonths + 1).every((v) => v === 0)).toBe(true);
  });

  it("pays the instalment from OA first and only the rest in cash", () => {
    const m = h.months.firstInstalment;
    expect(h.schedule.oaDraws[m]! + -h.schedule.recurring[m]!).toBeCloseTo(h.you.mortgage, 6);
    expect(h.you.mortgageFromOa).toBeGreaterThan(0);
    // All from cash when the user opts out of OA for the mortgage.
    const cashOnly = housingFor(sampleSources(), { mortgageFromOa: 0 }).h;
    expect(cashOnly.schedule.oaDraws[m]).toBe(0);
    expect(cashOnly.you.mortgageCash).toBeCloseTo(cashOnly.share * b.mortgage, 6);
  });

  it("doesn't count an OA-paid mortgage as a cash expense", () => {
    // Solo buyer whose OA inflow covers the instalment: zero cash mortgage.
    const solo = housingFor(sampleSources({ prefs: samplePrefs({ pSal: 0, pOA: 0, price: 400_000 }) })).h;
    expect(solo.share).toBe(1);
    expect(solo.household.oaInflow).toBeGreaterThan(solo.household.mortgage);
    expect(solo.you.mortgageCash).toBe(0);
    expect(sum(solo.schedule.recurring)).toBe(0);
    expect(sum(solo.schedule.oaDraws)).toBeGreaterThan(0);
  });

  it("stops the instalments when the loan ends", () => {
    const n = Math.round(plan.loanTerms.tenure * 12);
    expect(h.months.lastInstalment - h.months.firstInstalment + 1).toBe(n);
    expect(h.schedule.oaDraws[h.months.lastInstalment + 1] ?? 0).toBe(0);
    expect(h.schedule.loan[h.months.lastInstalment]).toBe(0);
  });

  it("values the flat at its price unless appreciation is set (0% by default)", () => {
    const k = plan.offsets.kcOffsetMonths;
    expect(h.schedule.value[k]).toBeCloseTo(h.share * 810_000, 6);
    expect(h.schedule.value[k + 120]).toBeCloseTo(h.share * 810_000, 6);
    const up = housingFor(sampleSources(), { appreciation: 0.02 }).h;
    expect(up.schedule.value[k + 120]).toBeCloseTo(up.share * 810_000 * Math.pow(1.02, 10), 4);
    // Equity at keys equals the downpayment (price − loan).
    expect(h.schedule.value[k]! - h.schedule.loan[k]!).toBeCloseTo(h.share * b.dpTotal, 4);
  });

  it("defaults your share to your part of household income", () => {
    expect(autoHousingShare(plan)).toBeCloseTo(7_000 / 13_000, 9);
    expect(housingFor(sampleSources(), { share: 0.5 }).h.share).toBe(0.5);
  });

  it("adds renovation at key collection, and rent/home costs from then on", () => {
    const { h: r } = housingFor(sampleSources(), { renovation: 40_000, rentSaved: 800, homeCosts: 150 });
    const k = plan.offsets.kcOffsetMonths;
    expect(r.schedule.oneOff[k]! - h.schedule.oneOff[k]!).toBeCloseTo(-40_000 * r.share * Math.pow(1.025, k / 12), 4);
    expect(r.schedule.recurring[k + 1]! - h.schedule.recurring[k + 1]!).toBeCloseTo(650 * Math.pow(1.025, (k + 1) / 12), 6);
  });

  it("treats past milestones as already paid", () => {
    // Keys collected in mid-2026: no downpayment ahead, instalments already running.
    const past = housingFor(
      sampleSources({
        prefs: samplePrefs({
          applicationYm: "2021-01",
          bookingDateActual: "2021-05-10",
          aflDateActual: "2022-01-10",
          keysDateActual: "2026-06-15",
        }),
      })
    ).h;
    expect(past.keysCollected).toBe(true);
    expect(past.you.cashUpfront).toBe(0);
    expect(past.you.cpfUpfront).toBe(0);
    expect(past.months.firstInstalment).toBe(0);
    expect(past.schedule.loan[0]).toBeLessThan(past.share * past.household.loan);
    expect(past.schedule.value[0]).toBeGreaterThan(0);
  });

  it("reads CPF already used from the logged payments, with accrued interest", () => {
    const rows = [
      { owner: "self", direction: "debit", fundingSource: "cpf_oa", amount: 10_000, txnDate: "2025-12-07" },
      { owner: "partner", direction: "debit", fundingSource: "cpf_oa", amount: 9_000, txnDate: "2025-12-07" },
      { owner: "self", direction: "debit", fundingSource: "cash", amount: 2_000, txnDate: "2025-12-07" },
    ] as BtoPaymentRow[];
    const used = cpfUsedBefore(rows, BTO_FIXTURE_TODAY);
    expect(used.principal).toBe(10_000);
    expect(used.accrued).toBeGreaterThan(240);
    expect(used.accrued).toBeLessThan(260);
  });
});

describe("minimum occupation period", () => {
  it("puts the end of the MOP on the timeline, 10 years after the keys by default", () => {
    const { h } = housingFor();
    expect(h.mop.years).toBe(10);
    expect(h.mop.endMonth).toBe(h.months.keys + 120);
    expect(h.mop.endAge).toBeCloseTo(AGE + h.mop.endMonth / 12, 5);
    expect(h.events.find((e) => e.key === "mop")?.month).toBe(h.mop.endMonth);
  });

  it("moves a sale planned inside the MOP to the day it ends", () => {
    const { h } = housingFor(sampleSources(), { monetise: true, monetiseAge: 45 });
    expect(h.mop.endAge).toBeGreaterThan(45);
    expect(h.sale?.month).toBe(h.mop.endMonth);
    expect(h.saleStatus).toMatchObject({ requestedAge: 45, reason: "after-mop" });
    expect(h.saleStatus!.age).toBeCloseTo(h.mop.endAge, 0);
    // No housing costs or instalments once sold.
    expect(h.schedule.oaDraws[h.mop.endMonth]).toBe(0);
  });

  it("keeps a sale planned after the MOP, and a 5-year MOP allows an earlier one", () => {
    const after = housingFor(sampleSources(), { monetise: true, monetiseAge: 55 }).h;
    expect(after.saleStatus).toMatchObject({ reason: "ok", age: 55 });
    const standard = housingFor(sampleSources({ prefs: samplePrefs({ mopYears: 5 }) }), { monetise: true, monetiseAge: 45 }).h;
    expect(standard.mop.endMonth).toBe(standard.months.keys + 60);
    expect(standard.saleStatus).toMatchObject({ reason: "ok", age: 45 });
  });

  it("doesn't model a sale when the MOP ends after the CPF projection's last sale age", () => {
    const plan = resolveBtoPlan(sampleSources());
    const h = buildFireHousing(plan, settings({ monetise: true, monetiseAge: 65 }), { ageNow: 62, planningAge: 95, inflation: 0.025 });
    expect(h.mop.endAge).toBeGreaterThan(70);
    expect(h.sale).toBeNull();
    expect(h.saleStatus).toMatchObject({ reason: "mop-too-late", age: null });
  });

  it("the engine sells at the end of the MOP, not at the age asked for", () => {
    const { r, h } = fireWith({}, { monetise: true, monetiseAge: 45 });
    expect(r.housing!.sale!.age).toBeCloseTo(h.mop.endAge, 0);
  });
});

describe("FIRE engine with the BTO plan (acceptance criteria)", () => {
  const { r: base, h } = fireWith();
  const noFlat = runFireEngine({ ...engineInput(), housing: null });

  it("a flat fully paid from CPF leaves the liquid portfolio alone but still costs CPF", () => {
    // In the fixture, pooled OA covers both downpayments and the OA inflow covers the instalment.
    expect(h.you.cashUpfront).toBe(0);
    expect(h.you.mortgageCash).toBe(0);
    expect(base.sim.portfolioAtRetirementReal).toBeCloseTo(noFlat.sim.portfolioAtRetirementReal, 6);
    expect(base.cpf.withdrawalAt55).toBeLessThan(noFlat.cpf.withdrawalAt55);
  });

  it("1 & 8: a dearer flat delays FIRE; a cheaper one brings it forward", () => {
    const dear = fireWith({ price: 1_000_000 }).r;
    const cheap = fireWith({ price: 600_000 }).r;
    expect(dear.sim.portfolioAtRetirementReal).toBeLessThan(base.sim.portfolioAtRetirementReal);
    expect(cheap.sim.portfolioAtRetirementReal).toBeGreaterThanOrEqual(base.sim.portfolioAtRetirementReal);
    expect(cheap.cpf.withdrawalAt55).toBeGreaterThan(base.cpf.withdrawalAt55);
    expect(fireAgeOf(dear)!).toBeGreaterThanOrEqual(fireAgeOf(base)!);
    expect(fireAgeOf(cheap)!).toBeLessThanOrEqual(fireAgeOf(base)!);
    expect(fireAgeOf(noFlat)!).toBeLessThanOrEqual(fireAgeOf(cheap)!);
  });

  it("2: the downpayment scheme changes cash and CPF timing", () => {
    const st = fireWith({ staggered: true });
    expect(st.h.events.find((e) => e.key === "afl")!.cpf + st.h.events.find((e) => e.key === "afl")!.cash).toBeLessThan(
      h.events.find((e) => e.key === "afl")!.cpf + h.events.find((e) => e.key === "afl")!.cash
    );
  });

  it("3 & 4: loan tenure and interest rate flow into the instalments", () => {
    const long = fireWith({ tenure: 30 });
    const dear = fireWith({ rate: 3.5 });
    expect(long.h.you.mortgage).toBeLessThan(h.you.mortgage);
    expect(long.h.months.lastInstalment).toBeGreaterThan(h.months.lastInstalment);
    expect(dear.h.you.mortgage).toBeGreaterThan(h.you.mortgage);
    expect(dear.h.household.totalInterest).toBeGreaterThan(h.household.totalInterest);
  });

  it("5: OA used for housing leaves CPF and lowers projected OA; using less OA keeps more", () => {
    const at50 = (rr: typeof base) => rr.cpf.rows.find((row) => row.age >= 50)!;
    expect(at50(base).oa).toBeLessThan(at50(noFlat).oa);
    const lessOa = fireWith({}, { mortgageFromOa: 0.5 }).r;
    expect(at50(lessOa).oa).toBeGreaterThan(at50(base).oa);
    expect(base.housing!.cpfHousing.find((row) => row.age >= 50)!.principal).toBeGreaterThan(0);
    expect(base.housing!.cpfHousing.find((row) => row.age >= 50)!.accrued).toBeGreaterThan(0);
  });

  it("6: a later key collection moves the housing cash flows later", () => {
    const later = fireWith({ yrsToKeys: 5 });
    expect(later.h.months.keys).toBe(h.months.keys + 12);
    expect(later.h.months.firstInstalment).toBe(h.months.firstInstalment + 12);
    const firstDraw = (hh: typeof h) => hh.schedule.oaDraws.findIndex((v, i) => v > 0 && i > hh.months.keys);
    expect(firstDraw(later.h)).toBe(firstDraw(h) + 12);
  });

  it("7: investing after the keys reflects the cash part of the mortgage", () => {
    const k = h.months.firstInstalment;
    expect(h.schedule.recurring[k]).toBeCloseTo(-h.you.mortgageCash, 6);
    // Explicit after-keys investing replaces contribution + recurring housing while working.
    const over = fireWith({}, { investAfterKeys: 500 }).r;
    expect(over.sim.portfolioAtRetirementReal).toBeLessThan(base.sim.portfolioAtRetirementReal);
  });

  it("9: property equity counts in net worth, never in the accessible portfolio", () => {
    const hr = base.housing!;
    expect(base.simInput.accessibleNow).toBe(noFlat.simInput.accessibleNow);
    const atKeys = hr.wealth.find((w) => w.age >= AGE + h.months.keys / 12 + 1)!;
    expect(atKeys.propertyEquity).toBeGreaterThan(0);
    expect(atKeys.netWorth).toBeCloseTo(atKeys.portfolio + (atKeys.cpf ?? 0) + atKeys.propertyEquity, 6);
    expect(base.progress).toBe(noFlat.progress);
  });

  it("selling at 65 (opt-in) refunds CPF with interest first, then releases the rest", () => {
    // At 0% appreciation the CPF owed can exceed the equity: the refund is capped at the proceeds.
    const flat = fireWith({}, { monetise: true, monetiseAge: 65 }).r.housing!.sale!;
    expect(flat.refund).toBeLessThanOrEqual(flat.grossEquity + 1e-6);
    expect(flat.released).toBeCloseTo(Math.max(0, flat.grossEquity - flat.refund), 4);

    const grown = { appreciation: 0.03 };
    const kept = fireWith({}, grown).r;
    const sold = fireWith({}, { ...grown, monetise: true, monetiseAge: 65, releaseShare: 1 }).r;
    const base = kept;
    const s = sold.housing!.sale!;
    expect(s.refund).toBeGreaterThan(0);
    expect(s.released).toBeCloseTo(Math.max(0, s.grossEquity - s.refund), 4);
    const at66 = (rr: typeof base) => rr.sim.years.find((y) => y.age >= 66)!.portfolioReal;
    expect(at66(sold) - at66(base)).toBeGreaterThan(s.released * 0.3);
    const after = sold.housing!.wealth.find((w) => w.age > 66)!;
    expect(after.propertyEquity).toBeCloseTo(0, 6);
  });

  it("flags a housing payment the portfolio can't cover before retirement", () => {
    const broke = runFireEngine({
      ...engineInput(),
      accessibleNow: 0,
      monthlyContribution: 0,
      cpf: { oa: 0, sa: 0, ma: 0 },
      housing: housingFor(sampleSources({ selfOA: 0, prefs: samplePrefs({ pOA: 0 }) })).h,
    });
    expect(broke.sim.preRetirementShortfallReal).toBeGreaterThan(0);
    expect(broke.sim.preRetirementShortfallAge).not.toBeNull();
    for (const y of broke.sim.years) expect(y.portfolio).toBeGreaterThanOrEqual(0);
  });

  it("10: leaves the BTO planner's own figures untouched", () => {
    const plain = resolveBtoPlan(sampleSources()).result;
    expect(fireWith().plan.result).toEqual(plain);
  });
});

describe("compareBtoPrices", () => {
  it("runs each price through the same chain and orders FIRE ages by price", () => {
    const prices = [750_000, 810_000, 850_000];
    const rows = compareBtoPrices({
      sources: sampleSources(),
      settings: settings(),
      engineInput: engineInput(),
      prices,
      includeNoFlat: true,
    });
    expect(rows.map((r) => r.price)).toEqual([null, ...prices]);
    expect(rows[2]!.isCurrent).toBe(true);
    const [none, a, b, c] = rows;
    expect(a!.mortgage).toBeLessThan(b!.mortgage);
    expect(b!.mortgage).toBeLessThan(c!.mortgage);
    expect(a!.downpayment).toBeLessThan(c!.downpayment);
    expect(a!.accessibleAtRetirement).toBeGreaterThan(c!.accessibleAtRetirement);
    expect(none!.accessibleAtRetirement).toBeGreaterThanOrEqual(a!.accessibleAtRetirement);
    expect(a!.fireAge!).toBeLessThanOrEqual(c!.fireAge!);
    // The current-price row matches the full engine run exactly.
    const full = fireWith().r;
    expect(b!.fireAge).toBe(fireAgeOf(full));
  });

  it("suggests prices around the plan", () => {
    expect(defaultScenarioPrices(810_000)).toEqual([750_000, 810_000, 850_000]);
  });
});
