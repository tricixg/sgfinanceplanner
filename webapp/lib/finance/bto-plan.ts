import type { BtoPlannerPrefs, DashboardState } from "@/lib/types";
import {
  btoLoanTerms,
  buildBTOStages,
  computeBTO,
  resolveBTOMilestoneDates,
  resolveBTOMonthOffsets,
  resolveBtoOAMonthly,
  type BTOInputs,
  type BTOStage,
} from "./bto";
import { btoProjectionAdjustments, type BtoPaymentRow } from "./bto-reconcile";
import { cpfAgeForMonth } from "./cpf";
import { totalLoanLoadForMonth } from "./loanLoad";

/**
 * The BTO planner's single source of truth for turning saved planner settings
 * plus live CPF data into a costed plan. The BTO tab and the FIRE planner both
 * call this, so they can never disagree: same inputs, same `computeBTO()`.
 *
 * It only reads; nothing here knows about FIRE. The FIRE planner consumes the
 * result (see lib/fire/housing.ts) — the dependency runs one way only.
 */

export type BtoPlanSources = {
  /** Saved (or draft) planner settings, already resolved with the household's shared fields. */
  prefs: BtoPlannerPrefs;
  /** Your CPF OA today (profile). */
  selfOA: number;
  /** Partner's live OA from a linked household account, or null to use the plan's manual figure. */
  partnerOALive: number | null;
  /** Latest logged monthly OA contribution for you / your partner (null when none is logged). */
  contribOA: { self: number | null; partner: number | null };
  dateOfBirth: string | null | undefined;
  loans: DashboardState["loans"];
  otherLoans: DashboardState["otherLoans"];
  /** BTO payments logged in the CPF transaction log (yours and your partner's). */
  payments: BtoPaymentRow[];
  todayYmd: string;
};

export type ResolvedBtoPlan = {
  prefs: BtoPlannerPrefs;
  todayYmd: string;
  inputs: BTOInputs;
  loanTerms: ReturnType<typeof btoLoanTerms>;
  offsets: ReturnType<typeof resolveBTOMonthOffsets>;
  milestones: ReturnType<typeof resolveBTOMilestoneDates>;
  stages: BTOStage[];
  payAdj: ReturnType<typeof btoProjectionAdjustments>;
  /** The logged BTO payments the plan was built from. */
  payments: BtoPaymentRow[];
  /** Partner OA actually used (live if linked, else manual). */
  partnerOA: number;
  result: ReturnType<typeof computeBTO>;
};

export function resolveBtoPlan(src: BtoPlanSources): ResolvedBtoPlan {
  const p = src.prefs;
  const todayYm = src.todayYmd.slice(0, 7);
  const partnerOA = src.partnerOALive ?? p.pOA;

  // Logged BTO payments feed the projection: grant credits still sitting in
  // OA are taken back out (the plan already credits them against the bills),
  // and bills already paid aren't drawn again.
  const payAdj = btoProjectionAdjustments(src.payments);
  const tOA = Math.max(0, src.selfOA - payAdj.unspentGrantSelf);
  const pOA = src.partnerOALive != null ? Math.max(0, partnerOA - payAdj.unspentGrantPartner) : partnerOA;

  const { tOAMonthly, pOAMonthly } = resolveBtoOAMonthly(
    p,
    src.contribOA,
    cpfAgeForMonth(src.dateOfBirth ?? null, todayYm)
  );
  const offsets = resolveBTOMonthOffsets(p, src.todayYmd);
  const milestones = resolveBTOMilestoneDates(p);
  // A bank loan's cap depends on debt repayments still running at key collection.
  const loanTerms = btoLoanTerms(p, {
    otherDebtMonthly: totalLoanLoadForMonth(src.loans, src.otherLoans ?? [], milestones.keysYmd.slice(0, 7)),
  });

  const inputs: BTOInputs = {
    price: p.price,
    rate: loanTerms.rate,
    tenure: loanTerms.tenure,
    optionFee: p.optionFee,
    legalFee: p.legalFee,
    staggered: p.staggered,
    maxLoanEligible: loanTerms.maxLoanEligible,
    minCashPct: loanTerms.minCashPct,
    schemes: p.schemes,
    tSal: p.tSal,
    pSal: p.pSal,
    pOA,
    tOA,
    tOAMonthly,
    pOAMonthly,
    ...offsets,
    todayYm,
    alreadyPaidAFL: payAdj.alreadyPaidAFL,
    alreadyPaidKC: payAdj.alreadyPaidKC,
  };

  return {
    prefs: p,
    todayYmd: src.todayYmd,
    inputs,
    loanTerms,
    offsets,
    milestones,
    stages: buildBTOStages(p, src.todayYmd),
    payAdj,
    payments: src.payments,
    partnerOA,
    result: computeBTO(inputs),
  };
}

/**
 * Housing loan amortisation with the same annuity formula `computeBTO()` uses
 * for the monthly instalment. `balanceAfter(k)` is the outstanding loan after
 * k instalments; interest is what the loan costs over its whole term.
 */
export function btoLoanSchedule(loan: number, ratePct: number, tenureYears: number) {
  const n = Math.max(1, Math.round(tenureYears * 12));
  const r = ratePct / 1200;
  const instalment =
    loan > 0 && r > 0 ? (loan * (r * Math.pow(1 + r, n))) / (Math.pow(1 + r, n) - 1) : loan / n;
  const balanceAfter = (k: number): number => {
    if (loan <= 0) return 0;
    const kk = Math.min(n, Math.max(0, Math.floor(k)));
    if (kk >= n) return 0;
    if (r === 0) return Math.max(0, loan - instalment * kk);
    const g = Math.pow(1 + r, kk);
    return Math.max(0, loan * g - (instalment * (g - 1)) / r);
  };
  return {
    months: n,
    instalment,
    totalInterest: Math.max(0, instalment * n - loan),
    balanceAfter,
  };
}
