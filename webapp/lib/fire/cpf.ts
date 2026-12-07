import { cpfAllocate } from "@/lib/finance/cpf";
import {
  ZERO_BALANCES,
  addBalances,
  monthlyCpfInterest,
  type CpfBalances,
} from "@/lib/finance/cpf-interest";
import { monIdx, ymFromMonIdx } from "@/lib/finance/helpers";
import {
  CPF_LIFE_ANCHOR_FRS,
  CPF_LIFE_PAYOUT_ANCHORS,
  CPF_RULES,
  bhsForYear,
  retirementSumsForCohort,
  type RetirementSums,
} from "./assumptions";

/**
 * CPF projection for an early retiree, to age 70.
 *
 * Reuses the app's CPF engine: `cpfAllocate` (2026 age-band contribution and allocation rates,
 * $8,000 ordinary-wage ceiling) and `monthlyCpfInterest` (monthly on the lowest balance, extra
 * interest, credited each December). On top of that it models what matters for FIRE:
 *  - contributions stop at the retirement age (no salary, no CPF);
 *  - MediSave is capped at the Basic Healthcare Sum; the excess flows to SA (RA from 55);
 *  - at 55 the Retirement Account is formed from SA, then OA, up to the cohort's Full Retirement
 *    Sum; the SA closes and any SA left over moves to OA;
 *  - the amount CPF allows out at 55 (everything left in OA if the FRS is met, otherwise up to
 *    $5,000) can be taken into the investment portfolio;
 *  - after 55, RA contributions stop at the FRS and the excess goes to OA;
 *  - OA used for a home loan (an input) leaves the account each month until the loan ends.
 * Before 55 the `sa` bucket is the Special Account; from 55 it is the Retirement Account.
 */

export type CpfProjectionInput = {
  balances: CpfBalances;
  /** Current age, fractional (e.g. 34.5). */
  ageNow: number;
  /** YYYY-MM of "now" (drives December interest crediting). */
  startYm: string;
  /** Calendar year the member turns 55 (fixes their retirement sums). */
  cohortYear: number;
  monthlySalary: number;
  salaryGrowth: number;
  /** Contributions stop from this age. */
  retirementAge: number;
  retirementSumGrowth: number;
  withdrawAt55: boolean;
  /** OA used for housing each month until `housingUntilAge` (0 = none). */
  housingMonthly?: number;
  housingUntilAge?: number;
  /** Last age to project (default 70). */
  endAge?: number;
  /**
   * A flat from the BTO planner (see lib/fire/housing.ts). Replaces housingMonthly when given.
   * Arrays are indexed by month from now.
   */
  housing?: CpfHousingInput;
};

export type CpfHousingInput = {
  /** OA paid towards the flat each month: downpayments and the OA part of each instalment. */
  oaDraws: number[];
  /** Grant money that passes through OA into the flat (adds to what is refunded on a sale). */
  grantCredits: number[];
  /** CPF already used for the flat before today, and the interest accrued on it. */
  usedBefore: { principal: number; accrued: number };
  /** Month the flat is sold: everything used, with accrued interest, goes back to OA. */
  saleMonth: number | null;
  /**
   * Your net sale proceeds (your share of the price less the outstanding loan). On a market-value
   * sale CPF asks for no more than the proceeds, so the refund is capped here.
   */
  saleProceeds?: number;
  /** Yearly accrued-interest rate on CPF used for housing (the OA rate). */
  accruedRate: number;
};

export type CpfYearRow = {
  age: number;
  oa: number;
  /** SA before 55, 0 after. */
  sa: number;
  /** Retirement Account (0 before 55). */
  ra: number;
  ma: number;
  total: number;
  contributions: number;
  /** CPF used for the flat so far (principal) and accrued interest on it — refundable on a sale. */
  housingPrincipal: number;
  housingAccrued: number;
};

export type CpfProjection = {
  rows: CpfYearRow[];
  sums: RetirementSums;
  /** Months projected (draws after this aren't modelled and fall to cash). */
  months: number;
  /** Per month: OA the flat needed that OA didn't have (to be paid in cash). */
  housingShortfall: number[];
  /** Amount refunded to OA on the sale (principal + accrued), or 0. */
  saleRefund: number;
  /** End of each month: CPF used for the flat (principal) and accrued interest on it. */
  housingLedger: { principal: number[]; accrued: number[] };
  /** RA balance right after it is formed at 55 (null if already past 55 at the start). */
  raAt55: number | null;
  /** RA "set aside" for CPF LIFE: RA at 55 plus RA contributions after 55, capped at the ERS. */
  raForLife: number;
  /** Cash allowed out at 55 (nominal). */
  withdrawalAt55: number;
  /** Months from now until the 55 withdrawal (null if none). */
  withdrawalMonth: number | null;
  /** Whether the RA reached the Full Retirement Sum at 55. */
  metFrs: boolean;
};

const MONTHS_CAP = 12 * 90;

export function projectCpf(input: CpfProjectionInput): CpfProjection {
  const endAge = input.endAge ?? CPF_RULES.latestPayoutStartAge;
  const sums = retirementSumsForCohort(input.cohortYear, input.retirementSumGrowth);
  const ageNow = Math.max(0, input.ageNow);
  let oa = Math.max(0, input.balances.oa);
  let sa = Math.max(0, input.balances.sa);
  let ma = Math.max(0, input.balances.ma);
  const alreadyPast55 = ageNow >= CPF_RULES.raFormationAge;
  let raFormed = alreadyPast55;
  let raAt55: number | null = null;
  let raContribAfter55 = 0;
  let withdrawalAt55 = 0;
  let withdrawalMonth: number | null = null;
  let metFrs = alreadyPast55 ? sa >= sums.frs : false;
  let pending: CpfBalances = ZERO_BALANCES;
  let salary = Math.max(0, input.monthlySalary);
  let yearContrib = 0;
  const startIdx = monIdx(input.startYm);
  const rows: CpfYearRow[] = [];
  const h = input.housing;
  let hPrincipal = h ? Math.max(0, h.usedBefore.principal) : 0;
  let hRefund = h ? hPrincipal + Math.max(0, h.usedBefore.accrued) : 0;
  const hGrowth = h ? Math.pow(1 + h.accruedRate, 1 / 12) : 1;
  let saleRefund = 0;

  // Rows show interest accrued but not yet credited, so a mid-year point is comparable with a
  // December one. Balances themselves are only credited in December, as CPF does.
  const push = (age: number) => {
    const o = oa + pending.oa;
    const s = sa + pending.sa;
    const mm = ma + pending.ma;
    rows.push({
      age,
      oa: o,
      sa: raFormed ? 0 : s,
      ra: raFormed ? s : 0,
      ma: mm,
      total: o + s + mm,
      contributions: yearContrib,
      housingPrincipal: hPrincipal,
      housingAccrued: hRefund - hPrincipal,
    });
    yearContrib = 0;
  };
  push(round1(ageNow));

  const months = Math.min(MONTHS_CAP, Math.max(0, Math.ceil((endAge - ageNow) * 12)));
  const housingShortfall = new Array<number>(months).fill(0);
  const ledgerPrincipal = h ? new Array<number>(months).fill(0) : [];
  const ledgerAccrued = h ? new Array<number>(months).fill(0) : [];
  for (let m = 0; m < months; m++) {
    const ageAt = ageNow + m / 12;
    const cpfAge = Math.floor(ageAt);
    const ym = ymFromMonIdx(startIdx + m);
    const year = Number(ym.slice(0, 4));

    if (!raFormed && cpfAge >= CPF_RULES.raFormationAge) {
      // Credit interest accrued so far this year before moving money (CPF does this at 55 too).
      oa += pending.oa;
      sa += pending.sa;
      ma += pending.ma;
      pending = ZERO_BALANCES;
      const fromSa = Math.min(sa, sums.frs);
      const fromOa = Math.min(oa, sums.frs - fromSa);
      const leftoverSa = sa - fromSa;
      oa = oa - fromOa + leftoverSa;
      sa = fromSa + fromOa;
      raFormed = true;
      raAt55 = sa;
      metFrs = sa >= sums.frs - 0.5;
      if (input.withdrawAt55) {
        if (metFrs) {
          withdrawalAt55 = oa;
          oa = 0;
        } else {
          // Up to $5,000 is always allowed, taken from OA first and then from RA savings.
          withdrawalAt55 = Math.min(CPF_RULES.unconditionalWithdrawal, oa + sa);
          const fromOaW = Math.min(oa, withdrawalAt55);
          oa -= fromOaW;
          sa -= withdrawalAt55 - fromOaW;
          raAt55 = sa;
        }
        withdrawalMonth = withdrawalAt55 > 0 ? m : null;
      }
    }

    // Interest on balances at the start of the month (contributions earn from next month).
    pending = addBalances(pending, monthlyCpfInterest({ oa, sa, ma }, cpfAge));

    if (ageAt < input.retirementAge && salary > 0) {
      const c = cpfAllocate(salary, cpfAge);
      yearContrib += c.oa + c.sa + c.ma;
      oa += c.oa;
      ma += c.ma;
      if (raFormed) {
        const room = Math.max(0, sums.frs - sa);
        const toRa = Math.min(room, c.sa);
        sa += toRa;
        raContribAfter55 += toRa;
        oa += c.sa - toRa;
      } else {
        sa += c.sa;
      }
    }

    if (h) {
      // Accrued interest: what the money would have earned in OA, owed back on a sale.
      hRefund *= hGrowth;
      if (h.saleMonth != null && m === h.saleMonth) {
        saleRefund = Math.min(hRefund, Math.max(0, h.saleProceeds ?? hRefund));
        oa += saleRefund;
        hRefund = 0;
        hPrincipal = 0;
      }
      const want = h.oaDraws[m] ?? 0;
      if (want > 0) {
        const draw = Math.min(oa, want);
        oa -= draw;
        housingShortfall[m] = want - draw;
        hPrincipal += draw;
        hRefund += draw;
      }
      const grant = h.grantCredits[m] ?? 0;
      if (grant > 0) {
        // Credited to OA and paid straight out to HDB: no effect on the balance, but refundable.
        hPrincipal += grant;
        hRefund += grant;
      }
      ledgerPrincipal[m] = hPrincipal;
      ledgerAccrued[m] = hRefund - hPrincipal;
    } else if ((input.housingMonthly ?? 0) > 0 && ageAt < (input.housingUntilAge ?? 0)) {
      // Mortgage instalments paid from OA leave the account (and stop earning interest).
      oa = Math.max(0, oa - (input.housingMonthly ?? 0));
    }

    if (ym.endsWith("-12")) {
      oa += pending.oa;
      sa += pending.sa;
      ma += pending.ma;
      pending = ZERO_BALANCES;
    }

    // MediSave above the Basic Healthcare Sum overflows (to SA, or RA up to FRS then OA from 55).
    const bhs = bhsForYear(year, input.retirementSumGrowth);
    if (ma > bhs) {
      const excess = ma - bhs;
      ma = bhs;
      if (raFormed) {
        const room = Math.max(0, sums.frs - sa);
        sa += Math.min(room, excess);
        oa += Math.max(0, excess - room);
      } else {
        sa += excess;
      }
    }

    if ((m + 1) % 12 === 0) {
      salary *= 1 + input.salaryGrowth;
      push(round1(ageNow + (m + 1) / 12));
    }
  }

  const basis = raFormed ? (raAt55 ?? sa) + raContribAfter55 : 0;
  return {
    rows,
    sums,
    months,
    housingShortfall,
    saleRefund,
    housingLedger: { principal: ledgerPrincipal, accrued: ledgerAccrued },
    raAt55,
    raForLife: Math.min(sums.ers, basis),
    withdrawalAt55,
    withdrawalMonth,
    metFrs,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Estimated CPF LIFE Standard Plan monthly payout (nominal, level for life) for an RA set aside at
 * 55, starting at `startAge` (65–70). Interpolates CPF Board's published illustrations in multiples
 * of the cohort's FRS, scales them to that cohort, and adds the deferral increase (up to 7%/year).
 */
export function estimateCpfLifeMonthly(raForLife: number, cohortFrs: number, startAge: number): number {
  if (!(raForLife > 0) || !(cohortFrs > 0)) return 0;
  const multiple = Math.min(2, raForLife / cohortFrs);
  const anchors = CPF_LIFE_PAYOUT_ANCHORS;
  let atAnchor = anchors[anchors.length - 1]!.monthly;
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1]!;
    const b = anchors[i]!;
    if (multiple <= b.frsMultiple) {
      const t = (multiple - a.frsMultiple) / (b.frsMultiple - a.frsMultiple);
      atAnchor = a.monthly + t * (b.monthly - a.monthly);
      break;
    }
  }
  const scaled = atAnchor * (cohortFrs / CPF_LIFE_ANCHOR_FRS);
  const start = Math.min(
    CPF_RULES.latestPayoutStartAge,
    Math.max(CPF_RULES.payoutEligibilityAge, Math.round(startAge))
  );
  return scaled * Math.pow(1 + CPF_RULES.deferralIncreasePerYear, start - CPF_RULES.payoutEligibilityAge);
}

export type CpfLifeStartOption = {
  startAge: number;
  monthlyNominal: number;
  /** Payout in today's dollars at the moment it starts. */
  monthlyRealAtStart: number;
  /** Total nominal payouts received by the planning age. */
  totalToPlanningAge: number;
};

export function cpfLifeStartComparison(
  raForLife: number,
  cohortFrs: number,
  ageNow: number,
  inflation: number,
  planningAge: number
): CpfLifeStartOption[] {
  const out: CpfLifeStartOption[] = [];
  for (let age = CPF_RULES.payoutEligibilityAge; age <= CPF_RULES.latestPayoutStartAge; age++) {
    const monthly = estimateCpfLifeMonthly(raForLife, cohortFrs, age);
    const yearsAway = Math.max(0, age - ageNow);
    out.push({
      startAge: age,
      monthlyNominal: monthly,
      monthlyRealAtStart: monthly / Math.pow(1 + inflation, yearsAway),
      totalToPlanningAge: monthly * 12 * Math.max(0, planningAge - age),
    });
  }
  return out;
}
