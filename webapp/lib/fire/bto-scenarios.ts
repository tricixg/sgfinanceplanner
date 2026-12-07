import { resolveBtoPlan, type BtoPlanSources, type ResolvedBtoPlan } from "@/lib/finance/bto-plan";
import { runFireEngine, type FireEngineInput, type FireResult } from "./engine";
import { buildFireHousing, type FireHousing } from "./housing";
import type { FireHousingSettings } from "./plan";

/**
 * The BTO what-if: the same BTO planner, the same FIRE engine and the same assumptions, with only
 * the flat's price changed. Each row is one full pass through resolveBtoPlan() → buildFireHousing()
 * → runFireEngine(), so a scenario can never disagree with what the BTO tab would show at that price.
 */

export type BtoPriceScenario = {
  key: string;
  label: string;
  /** null for the "no flat" baseline. */
  price: number | null;
  isCurrent: boolean;
  downpayment: number;
  /** Household cash and CPF OA for the stages still ahead, from the BTO planner. */
  cashRequired: number;
  cpfRequired: number;
  yourCash: number;
  yourCpf: number;
  mortgage: number;
  totalInterest: number;
  /** Your OA right after key collection (BTO planner projection). */
  yourOaAfterKeys: number;
  /** What you invest a month after the keys, today's dollars. */
  monthlyInvestAfterKeys: number;
  /** Accessible portfolio at your retirement age, today's dollars. */
  accessibleAtRetirement: number;
  /** Accessible portfolio at retirement ÷ the target FIRE number. */
  progressAtRetirement: number | null;
  fireAge: number | null;
  preRetirementShortfall: number;
};

export function fireAgeOf(r: FireResult): number | null {
  return r.cpfAwareFireAge ?? r.classicFireAge;
}

/** Around the planned price: −7.5% and +5%, rounded to $5,000 (the user can type their own). */
export function defaultScenarioPrices(price: number): number[] {
  const round = (v: number) => Math.max(5_000, Math.round(v / 5_000) * 5_000);
  return [round(price * 0.925), price, round(price * 1.05)];
}

export function scenarioRow(
  key: string,
  label: string,
  r: FireResult,
  monthlyContribution: number,
  housing: FireHousing | null,
  isCurrent: boolean
): BtoPriceScenario {
  const h = housing;
  const investAfter = h
    ? (h.schedule.investOverride?.monthly ?? monthlyContribution + h.you.monthlyCashChangeAfterKeys)
    : monthlyContribution;
  return {
    key,
    label,
    price: h?.price ?? null,
    isCurrent,
    downpayment: h?.household.downpayment ?? 0,
    cashRequired: h?.household.cashTotal ?? 0,
    cpfRequired: h?.household.cpfTotal ?? 0,
    yourCash: h?.you.cashUpfront ?? 0,
    yourCpf: h?.you.cpfUpfront ?? 0,
    mortgage: h?.household.mortgage ?? 0,
    totalInterest: h?.household.totalInterest ?? 0,
    yourOaAfterKeys: h?.you.oaAfterKeys ?? 0,
    monthlyInvestAfterKeys: investAfter,
    accessibleAtRetirement: r.sim.portfolioAtRetirementReal,
    progressAtRetirement:
      r.numbers.target != null && r.numbers.target > 0 ? r.sim.portfolioAtRetirementReal / r.numbers.target : null,
    fireAge: fireAgeOf(r),
    preRetirementShortfall: r.sim.preRetirementShortfallReal,
  };
}

/** Resolve the BTO plan at another price, keeping every other planner setting. */
export function btoPlanAtPrice(sources: BtoPlanSources, price: number): ResolvedBtoPlan {
  return resolveBtoPlan({ ...sources, prefs: { ...sources.prefs, price } });
}

export function compareBtoPrices(args: {
  sources: BtoPlanSources;
  settings: FireHousingSettings;
  /** The FIRE inputs without housing; each scenario adds its own. */
  engineInput: Omit<FireEngineInput, "housing">;
  prices: number[];
  /** Also show the "no flat" baseline. */
  includeNoFlat?: boolean;
}): BtoPriceScenario[] {
  const { sources, settings, engineInput, prices } = args;
  const ageNow = engineInput.ageNow ?? 35;
  const ctx = {
    ageNow,
    planningAge: Math.max(engineInput.plan.planningAge, Math.ceil(ageNow) + 1),
    inflation: engineInput.plan.inflation,
  };
  const rows: BtoPriceScenario[] = [];
  if (args.includeNoFlat) {
    const r = runFireEngine({ ...engineInput, housing: null }, { lite: true });
    rows.push(scenarioRow("none", "No flat", r, engineInput.monthlyContribution, null, false));
  }
  const current = sources.prefs.price;
  for (const price of prices) {
    const housing = buildFireHousing(btoPlanAtPrice(sources, price), settings, ctx);
    const r = runFireEngine({ ...engineInput, housing }, { lite: true });
    rows.push(
      scenarioRow(`p${price}`, price === current ? "Your plan" : "What if", r, engineInput.monthlyContribution, housing, price === current)
    );
  }
  return rows;
}
