import { daysBetweenYmd } from "@/lib/finance/calendar";
import { btoLoanSchedule, type ResolvedBtoPlan } from "@/lib/finance/bto-plan";
import type { BtoPaymentRow } from "@/lib/finance/bto-reconcile";
import type { BTOStageId } from "@/lib/finance/bto";
import { CPF_BASE_RATES } from "@/lib/finance/cpf-interest";
import { btoMopEndYmd } from "@/lib/finance/bto";
import { MONETISE_AGE_RANGE, type FireHousingSettings } from "./plan";

/**
 * Translates the BTO planner's plan into what the FIRE engine needs, from YOUR side of the
 * household. The BTO planner stays the only place the flat is costed: every bill, the CPF/cash split
 * at each stage, the grants, the loan and the instalment come from `resolveBtoPlan()` (and so from
 * `computeBTO()`). Nothing here recalculates them; it only places them in time and takes your share.
 *
 * Three month-by-month schedules come out, indexed from this month (0):
 *  - `oneOff` / `recurring` cash: what leaves (−) or returns to (+) your accessible portfolio —
 *    option fee, cash parts of the downpayments, renovation, the cash part of the mortgage, new home
 *    costs, rent you stop paying;
 *  - `oaDraws`: what leaves your CPF OA — the CPF parts of the downpayments and the OA part of each
 *    instalment. These never touch cash, so a mortgage paid from OA isn't also a cash expense;
 *  - property: your share of the flat's value and outstanding loan, for net worth only. Equity is
 *    never part of the accessible portfolio unless the optional sale is switched on.
 */

/** CPF charges accrued interest on housing withdrawals at the OA rate (2.5% a year). */
export const CPF_HOUSING_ACCRUED_RATE = CPF_BASE_RATES.oa;

export type FireHousingEvent = {
  month: number;
  key: BTOStageId | "renovation" | "mop" | "sale";
  label: string;
  /** Your cash for this event (nominal). */
  cash: number;
  /** Your CPF OA for this event (nominal). */
  cpf: number;
  /** Grant money (your share) that passes through OA into the flat. */
  grant: number;
  done: boolean;
};

export type FireHousing = {
  projectName: string;
  price: number;
  loanType: "hdb" | "bank";
  rate: number;
  tenure: number;
  /** Your share of the flat (0–1) and whether it was worked out from household income. */
  share: number;
  shareIsAuto: boolean;
  keysYmd: string;
  keysCollected: boolean;
  /** Months from now: booking, AFL, key collection, first and last instalment. */
  months: { booking: number; afl: number; keys: number; firstInstalment: number; lastInstalment: number };
  /** Household totals, straight from the BTO planner. */
  household: {
    downpayment: number;
    grants: number;
    loan: number;
    bsd: number;
    legalFee: number;
    optionFee: number;
    cashTotal: number;
    cpfTotal: number;
    mortgage: number;
    totalInterest: number;
    oaInflow: number;
    mortgageFromOa: number;
    mortgageCash: number;
    oaAfterKeys: number;
    income: number;
  };
  /** Your share of each figure. */
  you: {
    cashUpfront: number;
    cpfUpfront: number;
    grant: number;
    renovation: number;
    mortgage: number;
    mortgageFromOa: number;
    mortgageCash: number;
    oaContribution: number;
    oaAfterKeys: number;
    rentSaved: number;
    homeCosts: number;
    /** Change to your monthly cash once the instalments start (negative = less to invest). */
    monthlyCashChangeAfterKeys: number;
  };
  events: FireHousingEvent[];
  /** CPF already used for the flat before today (from your logged payments), with accrued interest. */
  usedBefore: { principal: number; accrued: number };
  schedule: {
    oneOff: number[];
    recurring: number[];
    oaDraws: number[];
    grantCredits: number[];
    investOverride: { fromMonth: number; monthly: number } | null;
    /** Your share of the flat's value / outstanding loan, nominal, before any sale. */
    value: number[];
    loan: number[];
    /** Before the keys: what you've paid towards the flat so far (your share, gross). */
    paidTowards: number[];
  };
  /**
   * Minimum occupation period, from the BTO planner: the flat can't be sold before it ends.
   * endMonth is from now (negative once past).
   */
  mop: { years: number; endMonth: number; endYmd: string; endAge: number; ended: boolean };
  /** The optional sale (monetise scenario). The engine settles the CPF refund and the proceeds. */
  sale: { month: number; grossEquity: number; releaseShare: number } | null;
  /**
   * How the sale age you chose was applied (null when the sale scenario is off): "ok", moved to
   * the end of the MOP ("after-mop"), or not modelled because the MOP ends after the CPF
   * projection's last sale age or the planning horizon ("mop-too-late").
   */
  saleStatus: { requestedAge: number; age: number | null; reason: "ok" | "after-mop" | "mop-too-late" } | null;
};

export type FireHousingContext = {
  ageNow: number;
  planningAge: number;
  inflation: number;
};

const MAX_MONTHS = 12 * 100;

/** Your default share: your part of household income (all of it with no partner figures). */
export function autoHousingShare(plan: ResolvedBtoPlan): number {
  const { tSal, pSal, pOA } = plan.prefs;
  if (pSal <= 0 && plan.partnerOA <= 0 && pOA <= 0) return 1;
  if (tSal + pSal <= 0) return 0.5;
  return tSal / (tSal + pSal);
}

/** CPF OA already paid towards the flat from your account (logged), with accrued interest to today. */
export function cpfUsedBefore(payments: BtoPaymentRow[], todayYmd: string): { principal: number; accrued: number } {
  let principal = 0;
  let accrued = 0;
  for (const r of payments) {
    if (r.owner !== "self" || r.direction !== "debit" || r.fundingSource !== "cpf_oa") continue;
    principal += r.amount;
    const months = Math.max(0, daysBetweenYmd(r.txnDate.slice(0, 10), todayYmd) / 30.44);
    accrued += r.amount * (Math.pow(1 + CPF_HOUSING_ACCRUED_RATE, months / 12) - 1);
  }
  return { principal, accrued };
}

export function hasBtoPlan(plan: ResolvedBtoPlan | null | undefined): plan is ResolvedBtoPlan {
  return plan != null && plan.prefs.price > 0;
}

export function buildFireHousing(
  plan: ResolvedBtoPlan,
  settings: FireHousingSettings,
  ctx: FireHousingContext
): FireHousing {
  const b = plan.result;
  const p = plan.prefs;
  const N = Math.min(MAX_MONTHS, Math.max(1, Math.round((ctx.planningAge - ctx.ageNow) * 12) + 1));
  const shareIsAuto = settings.share == null;
  const share = settings.share ?? autoHousingShare(plan);
  const status = (id: BTOStageId) => plan.stages.find((s) => s.id === id)?.status;
  const bookingDone = status("booking") === "done";
  const aflDone = status("afl") === "done";
  const keysCollected = status("keys") === "done";
  const clamp = (m: number) => Math.min(N - 1, Math.max(0, m));
  const { bookingOffsetMonths, aflOffsetMonths, kcOffsetMonths } = plan.offsets;
  const inflIdx = (m: number) => Math.pow(1 + ctx.inflation, m / 12);

  const oneOff = new Array<number>(N).fill(0);
  const recurring = new Array<number>(N).fill(0);
  const oaDraws = new Array<number>(N).fill(0);
  const grantCredits = new Array<number>(N).fill(0);
  const events: FireHousingEvent[] = [];

  // --- Stage payments (only stages still ahead: what's past is already in today's balances) ---
  const push = (e: FireHousingEvent) => {
    events.push(e);
    if (e.done) return;
    const m = clamp(e.month);
    oneOff[m] -= e.cash;
    oaDraws[m] += e.cpf;
    grantCredits[m] += e.grant;
  };
  push({
    month: bookingOffsetMonths,
    key: "booking",
    label: "Booking: option fee",
    cash: share * b.optionFee,
    cpf: 0,
    grant: 0,
    done: bookingDone,
  });
  push({
    month: aflOffsetMonths,
    key: "afl",
    label: "Sign AFL: downpayment, stamp duty, legal fee",
    cash: share * b.cashAFL,
    cpf: b.cpfUsedAFLSelf,
    grant: share * b.grantAppliedAFL,
    done: aflDone,
  });
  push({
    month: kcOffsetMonths,
    key: "keys",
    label: "Key collection: rest of the downpayment",
    cash: share * b.cashKC,
    cpf: b.cpfUsedKCSelf,
    grant: share * b.grantAppliedKC,
    done: keysCollected,
  });
  const renovation = settings.renovation * share;
  if (renovation > 0 && !keysCollected) {
    push({
      month: kcOffsetMonths,
      key: "renovation",
      label: "Renovation & furnishing",
      cash: renovation * inflIdx(kcOffsetMonths),
      cpf: 0,
      grant: 0,
      done: false,
    });
  }

  // --- Mortgage ---
  const sched = btoLoanSchedule(b.loan, plan.loanTerms.rate, plan.loanTerms.tenure);
  const monthsSinceKeys = keysCollected
    ? Math.max(0, Math.round(daysBetweenYmd(plan.milestones.keysYmd, plan.todayYmd) / 30.44))
    : 0;
  const paidBefore = Math.min(sched.months, monthsSinceKeys);
  const firstInstalment = keysCollected ? 0 : kcOffsetMonths + 1;
  const remaining = sched.months - paidBefore;
  const lastInstalment = firstInstalment + remaining - 1;

  const oaInflow = plan.inputs.tOAMonthly + plan.inputs.pOAMonthly;
  // The BTO planner pays the instalment from the household's OA inflow first ("CPF-first").
  const householdFromOa = Math.min(b.mortgage, oaInflow) * settings.mortgageFromOa;
  const householdCash = Math.max(0, b.mortgage - householdFromOa);
  const yourOaShare = oaInflow > 0 ? plan.inputs.tOAMonthly / oaInflow : 0;
  const youFromOa = householdFromOa * yourOaShare;
  const youCash = householdCash * share;

  // --- Minimum occupation period: no sale before it ends ---
  const keysAt = keysCollected ? -monthsSinceKeys : kcOffsetMonths;
  const mopEndMonth = keysAt + Math.round(p.mopYears * 12);
  const mop = {
    years: p.mopYears,
    endMonth: mopEndMonth,
    endYmd: btoMopEndYmd(plan.milestones.keysYmd, p.mopYears),
    endAge: ctx.ageNow + mopEndMonth / 12,
    ended: mopEndMonth <= 0,
  };
  if (mopEndMonth > 0 && mopEndMonth < N) {
    events.push({ month: mopEndMonth, key: "mop", label: `Minimum occupation period ends (${p.mopYears} years)`, cash: 0, cpf: 0, grant: 0, done: false });
  }

  let saleMonth: number | null = null;
  let saleStatus: FireHousing["saleStatus"] = null;
  if (settings.monetise) {
    const requested = Math.max(1, Math.round((settings.monetiseAge - ctx.ageNow) * 12));
    const earliest = Math.max(requested, mopEndMonth, kcOffsetMonths + 1);
    // The CPF projection (and so the refund) runs to MONETISE_AGE_RANGE.max.
    const lastSaleMonth = Math.min(N - 1, Math.floor((MONETISE_AGE_RANGE.max - ctx.ageNow) * 12));
    if (earliest <= lastSaleMonth) saleMonth = earliest;
    saleStatus = {
      requestedAge: settings.monetiseAge,
      age: saleMonth != null ? Math.round((ctx.ageNow + saleMonth / 12) * 10) / 10 : null,
      reason: saleMonth == null ? "mop-too-late" : saleMonth > requested && mopEndMonth >= requested ? "after-mop" : "ok",
    };
  }
  const ownedUntil = saleMonth ?? N; // exclusive

  for (let m = Math.max(0, firstInstalment); m <= lastInstalment && m < ownedUntil; m++) {
    oaDraws[m] += youFromOa;
    recurring[m] -= youCash;
  }
  const costsFrom = keysCollected ? 0 : kcOffsetMonths + 1;
  for (let m = costsFrom; m < ownedUntil; m++) {
    recurring[m] += (settings.rentSaved - settings.homeCosts) * inflIdx(m);
  }

  // --- Property (your share) ---
  const value = new Array<number>(N).fill(0);
  const loan = new Array<number>(N).fill(0);
  const paidTowards = new Array<number>(N).fill(0);
  for (let m = 0; m < N; m++) {
    if (m >= keysAt) {
      value[m] = share * p.price * Math.pow(1 + settings.appreciation, (m - keysAt) / 12);
      const paid = paidBefore + Math.max(0, m - firstInstalment + 1);
      loan[m] = share * sched.balanceAfter(paid);
    } else {
      let paid = 0;
      if (bookingDone || m >= bookingOffsetMonths) paid = b.optionFee;
      // The AFL downpayment already includes the option fee.
      if (aflDone || m >= aflOffsetMonths) paid = b.dpAFL;
      paidTowards[m] = share * paid;
    }
  }

  const saleInfo =
    saleMonth != null
      ? {
          month: saleMonth,
          grossEquity: Math.max(0, value[saleMonth]! - loan[saleMonth]!),
          releaseShare: settings.releaseShare,
        }
      : null;
  if (saleInfo) {
    events.push({ month: saleMonth!, key: "sale", label: "Sell or downgrade", cash: 0, cpf: 0, grant: 0, done: false });
  }

  const cpfUpfront = (aflDone ? 0 : b.cpfUsedAFLSelf) + (keysCollected ? 0 : b.cpfUsedKCSelf);
  const cashUpfront =
    (bookingDone ? 0 : share * b.optionFee) +
    (aflDone ? 0 : share * b.cashAFL) +
    (keysCollected ? 0 : share * b.cashKC);
  const grantShare = share * b.totalGrants;

  return {
    projectName: p.projectName,
    price: p.price,
    loanType: p.loanAtKeys,
    rate: plan.loanTerms.rate,
    tenure: plan.loanTerms.tenure,
    share,
    shareIsAuto,
    keysYmd: plan.milestones.keysYmd,
    keysCollected,
    months: {
      booking: bookingOffsetMonths,
      afl: aflOffsetMonths,
      keys: kcOffsetMonths,
      firstInstalment,
      lastInstalment,
    },
    household: {
      downpayment: b.dpTotal,
      grants: b.totalGrants,
      loan: b.loan,
      bsd: b.bsd,
      legalFee: b.legalFee,
      optionFee: b.optionFee,
      cashTotal: b.totalCash,
      cpfTotal: b.totalCpf,
      mortgage: b.mortgage,
      totalInterest: sched.totalInterest,
      oaInflow,
      mortgageFromOa: householdFromOa,
      mortgageCash: householdCash,
      oaAfterKeys: b.balAfterKC,
      income: p.tSal + p.pSal,
    },
    you: {
      cashUpfront,
      cpfUpfront,
      grant: grantShare,
      renovation,
      mortgage: youFromOa + youCash,
      mortgageFromOa: youFromOa,
      mortgageCash: youCash,
      oaContribution: plan.inputs.tOAMonthly,
      oaAfterKeys: b.to,
      rentSaved: settings.rentSaved,
      homeCosts: settings.homeCosts,
      monthlyCashChangeAfterKeys: settings.rentSaved - settings.homeCosts - youCash,
    },
    events: events.sort((x, y) => x.month - y.month),
    usedBefore: cpfUsedBefore(plan.payments, plan.todayYmd),
    schedule: {
      oneOff,
      recurring,
      oaDraws,
      grantCredits,
      investOverride:
        settings.investAfterKeys != null ? { fromMonth: Math.max(0, costsFrom), monthly: settings.investAfterKeys } : null,
      value,
      loan,
      paidTowards,
    },
    mop,
    sale: saleInfo,
    saleStatus,
  };
}
