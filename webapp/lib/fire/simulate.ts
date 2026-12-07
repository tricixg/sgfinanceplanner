import { SRS_RULES } from "./assumptions";
import { nominalExpensesAt, realExpensesAt, type AnnualExpenses } from "./expenses";
import { monthlyRate, netReturn } from "./math";

/**
 * Month-by-month FIRE simulation in nominal dollars (see math.ts for the conventions).
 *
 * Accumulation (now → retirement age): the accessible portfolio grows at the net-of-fee return
 * and receives the monthly contribution, which rises once a year by `contributionGrowth`. SRS
 * grows separately with its own yearly top-up. The CPF amount allowed out at 55 is added to the
 * portfolio in the month it becomes available.
 *
 * Drawdown (retirement age → planning age): each month spending (general + healthcare, each with
 * its own inflation) is paid first from CPF LIFE income once it starts, then from the portfolio.
 * SRS opens at its statutory age and is withdrawn evenly over 10 years (only half of each
 * withdrawal is taxable), and the proceeds go into the portfolio. CPF balances themselves are
 * never spent — CPF only enters as the 55 withdrawal and CPF LIFE income, so it is not counted twice.
 */

export type FireSimInput = {
  ageNow: number;
  retirementAge: number;
  planningAge: number;
  /** Accessible portfolio today (investments + usable cash − debts). Negative is treated as 0. */
  accessibleNow: number;
  monthlyContribution: number;
  contributionGrowth: number;
  grossReturn: number;
  fee: number;
  inflation: number;
  healthcareInflation: number;
  /** Retirement spending, today's dollars. */
  expenses: AnnualExpenses;
  srs: { balance: number; annualContribution: number; accessAge: number; effectiveTaxRate: number };
  cpf: {
    withdrawalAt55: number;
    /** Months from now when the 55 withdrawal lands (null = none). */
    withdrawalMonth: number | null;
    lifeStartAge: number;
    /** Level nominal monthly payout from lifeStartAge. */
    lifeMonthly: number;
  };
  /** One-off fall in the portfolio and SRS in the first month of retirement (0.25 = −25%). */
  shockAtRetirement?: number;
  /** Cash flows from owning a flat (see lib/fire/housing.ts), by month from now. */
  housing?: FireSimHousing;
};

export type FireSimHousing = {
  /** One-off cash in (+) or out (−): downpayment cash, renovation, sale proceeds, OA shortfalls. */
  oneOff: number[];
  /** Monthly cash in (+) or out (−): cash part of the mortgage, home costs, rent no longer paid. */
  recurring: number[];
  /**
   * Monthly investing from this month while working, replacing the usual contribution AND the
   * recurring housing flows (the user's own after-keys figure already allows for them).
   */
  investOverride: { fromMonth: number; monthly: number } | null;
};

export type FireSimYear = {
  /** Age at the end of this simulated year. */
  age: number;
  phase: "accumulate" | "retire";
  portfolio: number;
  portfolioReal: number;
  srs: number;
  /** Cumulative contributions since today (excludes the starting balance). */
  contributions: number;
  /** Cumulative investment growth since today (net of fees). */
  growth: number;
  /** Spending during the year (nominal, retirement years only). */
  expenses: number;
  expensesReal: number;
  fromPortfolio: number;
  fromCpfLife: number;
  fromSrs: number;
  fromCpfWithdrawal: number;
  /** Net housing cash flow during the year (nominal; negative = paid out). */
  housing: number;
  /** Spending that could not be paid because the portfolio ran out (nominal). */
  unfunded: number;
};

export type FireSimResult = {
  years: FireSimYear[];
  retirementMonth: number;
  portfolioAtRetirement: number;
  portfolioAtRetirementReal: number;
  srsAtRetirement: number;
  /** Portfolio when CPF LIFE starts (null if it starts before retirement or after the plan ends). */
  portfolioAtCpfLife: number | null;
  portfolioAtCpfLifeReal: number | null;
  /** Age the portfolio first runs out (null = lasts to the planning age). */
  depletedAtAge: number | null;
  endPortfolio: number;
  endPortfolioReal: number;
  /** Total unfunded spending in today's dollars. */
  shortfallReal: number;
  /** Housing payments before retirement the portfolio couldn't cover (today's dollars). */
  preRetirementShortfallReal: number;
  /** Age at the first such shortfall (null = none). */
  preRetirementShortfallAge: number | null;
};

const MAX_MONTHS = 12 * 100;

type Acc = {
  months: number;
  r: number;
  infl: number;
};

function prep(input: FireSimInput): Acc {
  const months = Math.min(MAX_MONTHS, Math.max(0, Math.round((input.planningAge - input.ageNow) * 12)));
  return {
    months,
    r: monthlyRate(netReturn(input.grossReturn, input.fee)),
    infl: input.inflation,
  };
}

function emptyYear(age: number, phase: FireSimYear["phase"]): FireSimYear {
  return {
    age,
    phase,
    portfolio: 0,
    portfolioReal: 0,
    srs: 0,
    contributions: 0,
    growth: 0,
    expenses: 0,
    expensesReal: 0,
    fromPortfolio: 0,
    fromCpfLife: 0,
    fromSrs: 0,
    fromCpfWithdrawal: 0,
    housing: 0,
    unfunded: 0,
  };
}

/**
 * Runs the full plan. `startPortfolio` / `startMonth` let the solver begin at retirement with a
 * chosen balance (skipping accumulation); normally both are omitted.
 */
export function simulateFire(
  input: FireSimInput,
  opts: { startPortfolio?: number; startSrs?: number; startMonth?: number; endAge?: number } = {}
): FireSimResult {
  const { r, infl } = prep(input);
  const endAge = Math.min(opts.endAge ?? input.planningAge, input.planningAge);
  const totalMonths = Math.min(MAX_MONTHS, Math.max(0, Math.round((endAge - input.ageNow) * 12)));
  const retirementMonth = Math.max(0, Math.round((input.retirementAge - input.ageNow) * 12));
  const startMonth = opts.startMonth ?? 0;

  let portfolio = Math.max(0, opts.startPortfolio ?? input.accessibleNow);
  let srs = Math.max(0, opts.startSrs ?? input.srs.balance);
  const startValue = portfolio;
  let contribution = Math.max(0, input.monthlyContribution);
  // Contributions rise once a year, counted from today, even when the run starts later.
  const yearsIn = Math.pow(1 + input.contributionGrowth, Math.floor(startMonth / 12));
  if (startMonth > 0) contribution *= yearsIn;
  const h = input.housing;
  let override = h?.investOverride ? Math.max(0, h.investOverride.monthly) * yearsIn : 0;
  let preShortfallReal = 0;
  let preShortfallAge: number | null = null;
  let contributions = 0;
  let otherInflows = 0;
  let srsMonthlyDraw = 0;
  let srsDrawMonthsLeft = 0;
  const srsAccessMonth = Math.round((input.srs.accessAge - input.ageNow) * 12);
  const lifeStartMonth = Math.round((input.cpf.lifeStartAge - input.ageNow) * 12);

  const years: FireSimYear[] = [];
  let portfolioAtRetirement = retirementMonth <= startMonth ? portfolio : 0;
  let srsAtRetirement = retirementMonth <= startMonth ? srs : 0;
  let portfolioAtCpfLife: number | null = null;
  let depletedAtAge: number | null = null;
  let shortfallReal = 0;
  let year = emptyYear(0, retirementMonth <= startMonth ? "retire" : "accumulate");

  for (let m = startMonth; m < totalMonths; m++) {
    const t = m / 12;
    const index = Math.pow(1 + infl, t);
    const retired = m >= retirementMonth;
    year.phase = retired ? "retire" : year.phase;

    if (m === retirementMonth) {
      if (input.shockAtRetirement && input.shockAtRetirement > 0) {
        const keep = 1 - Math.min(1, input.shockAtRetirement);
        portfolio *= keep;
        srs *= keep;
      }
      portfolioAtRetirement = portfolio;
      srsAtRetirement = srs;
    }
    if (m === lifeStartMonth && lifeStartMonth >= retirementMonth) portfolioAtCpfLife = portfolio;

    // Growth on the balance held through the month.
    const growth = portfolio * r;
    portfolio += growth;
    srs *= 1 + r;

    if (input.cpf.withdrawalMonth != null && m === input.cpf.withdrawalMonth && input.cpf.withdrawalAt55 > 0) {
      portfolio += input.cpf.withdrawalAt55;
      otherInflows += input.cpf.withdrawalAt55;
      year.fromCpfWithdrawal += input.cpf.withdrawalAt55;
    }

    const oneOff = h?.oneOff[m] ?? 0;
    const recurring = h?.recurring[m] ?? 0;
    if (!retired) {
      const overridden = h?.investOverride != null && m >= h.investOverride.fromMonth;
      const invest = overridden ? override : contribution;
      const housingFlow = oneOff + (overridden ? 0 : recurring);
      portfolio += invest + housingFlow;
      contributions += invest;
      otherInflows += housingFlow;
      year.housing += housingFlow;
      if (portfolio < 0) {
        // A housing payment the portfolio can't meet: shown as a gap, never as negative wealth.
        const gap = -portfolio;
        year.unfunded += gap;
        preShortfallReal += gap / index;
        if (preShortfallAge == null && gap > 0.5) preShortfallAge = round1(input.ageNow + t);
        otherInflows += gap;
        portfolio = 0;
      }
      srs += Math.max(0, input.srs.annualContribution) / 12;
      year.contributions = contributions;
    } else {
      // SRS: penalty-free from the access age, drawn evenly over the spread period. The net cash
      // pays this month's spending first; anything left over is reinvested.
      let srsNet = 0;
      if (m >= srsAccessMonth && srs > 0) {
        if (srsDrawMonthsLeft <= 0) {
          srsDrawMonthsLeft = SRS_RULES.spreadYears * 12;
        }
        srsMonthlyDraw = srs / Math.max(1, srsDrawMonthsLeft);
        srs -= srsMonthlyDraw;
        srsDrawMonthsLeft -= 1;
        srsNet =
          srsMonthlyDraw * (1 - SRS_RULES.taxableShareAtRetirement * Math.max(0, input.srs.effectiveTaxRate));
      }

      const spend = nominalExpensesAt(input.expenses, t, infl, input.healthcareInflation) / 12;
      const cpfIncome = m >= lifeStartMonth ? input.cpf.lifeMonthly : 0;
      const fromCpf = Math.min(spend, cpfIncome);
      // CPF LIFE income above spending is reinvested.
      const surplus = cpfIncome - fromCpf;
      const fromSrs = Math.min(srsNet, spend - fromCpf);
      const housingFlow = oneOff + recurring;
      year.housing += housingFlow;
      // Housing money in (rent no longer paid, sale proceeds) joins the portfolio; housing costs
      // (cash part of the mortgage, home costs) are paid like spending.
      if (housingFlow > 0) portfolio += housingFlow;
      const need = spend - fromCpf - fromSrs + Math.max(0, -housingFlow);
      year.expenses += spend;
      year.expensesReal += spend / index;
      year.fromCpfLife += fromCpf;
      year.fromSrs += fromSrs;
      portfolio += surplus + (srsNet - fromSrs);
      if (portfolio >= need) {
        portfolio -= need;
        year.fromPortfolio += need;
      } else {
        const paid = Math.max(0, portfolio);
        const gap = need - paid;
        year.fromPortfolio += paid;
        year.unfunded += gap;
        shortfallReal += gap / index;
        portfolio = 0;
        if (depletedAtAge == null && gap > 0.5) depletedAtAge = round1(input.ageNow + t);
      }
    }

    if ((m + 1) % 12 === 0 || m === totalMonths - 1) {
      const endT = (m + 1) / 12;
      const endIndex = Math.pow(1 + infl, endT);
      year.age = round1(input.ageNow + endT);
      year.portfolio = portfolio;
      year.portfolioReal = portfolio / endIndex;
      year.srs = srs;
      year.contributions = contributions;
      // Growth is only meaningful while saving (afterwards withdrawals mix in).
      year.growth = !retired ? portfolio - startValue - contributions - otherInflows : 0;
      years.push(year);
      year = emptyYear(0, retired ? "retire" : "accumulate");
      year.contributions = contributions;
      if (m + 1 < totalMonths) {
        contribution *= 1 + input.contributionGrowth;
        override *= 1 + input.contributionGrowth;
      }
    }
  }

  const endT = totalMonths / 12;
  const endIndex = Math.pow(1 + infl, endT);
  const retIndex = Math.pow(1 + infl, retirementMonth / 12);
  const lifeIndex = Math.pow(1 + infl, Math.max(0, lifeStartMonth) / 12);
  return {
    years,
    retirementMonth,
    portfolioAtRetirement,
    portfolioAtRetirementReal: portfolioAtRetirement / retIndex,
    srsAtRetirement,
    portfolioAtCpfLife,
    portfolioAtCpfLifeReal: portfolioAtCpfLife == null ? null : portfolioAtCpfLife / lifeIndex,
    depletedAtAge,
    endPortfolio: portfolio,
    endPortfolioReal: portfolio / endIndex,
    shortfallReal,
    preRetirementShortfallReal: preShortfallReal,
    preRetirementShortfallAge: preShortfallAge,
  };
}

/**
 * Smallest accessible portfolio AT RETIREMENT (nominal) that pays every month of spending up to
 * `endAge` without running out, given the same SRS, CPF withdrawal and CPF LIFE income.
 * With endAge = CPF LIFE start age this is the "bridge" capital; with the planning age it is the
 * total capital needed. Returns the nominal amount and the same in today's dollars.
 */
export function requiredCapitalAtRetirement(
  input: FireSimInput,
  endAge: number,
  srsAtRetirement: number
): { nominal: number; real: number } {
  const startMonth = Math.max(0, Math.round((input.retirementAge - input.ageNow) * 12));
  if (endAge <= input.retirementAge) return { nominal: 0, real: 0 };
  const noShock = { ...input, shockAtRetirement: 0 };
  const run = (p: number) =>
    simulateFire(noShock, { startPortfolio: p, startSrs: srsAtRetirement, startMonth, endAge });
  if (run(0).depletedAtAge == null) return { nominal: 0, real: 0 };
  const yearsSpan = Math.max(1, endAge - input.retirementAge);
  const firstYear = nominalExpensesAt(input.expenses, startMonth / 12, input.inflation, input.healthcareInflation);
  let lo = 0;
  let hi = Math.max(1_000, firstYear * yearsSpan * 4);
  // Expand until the upper bound is enough (high healthcare inflation can outrun returns).
  for (let i = 0; i < 20 && run(hi).depletedAtAge != null; i++) hi *= 2;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (run(mid).depletedAtAge == null) hi = mid;
    else lo = mid;
    if (hi - lo < 1) break;
  }
  const index = Math.pow(1 + input.inflation, startMonth / 12);
  return { nominal: hi, real: hi / index };
}

/**
 * Classic FIRE age: the first age at which the accessible portfolio (with contributions continuing)
 * reaches the FIRE number for that age, in today's dollars. Portfolio only: CPF (including the 55
 * withdrawal), CPF LIFE and SRS are left out — they count in the CPF-aware FIRE age instead.
 */
export function classicFireAge(
  input: FireSimInput,
  withdrawalRate: number,
  maxAge = 80
): number | null {
  if (!(withdrawalRate > 0)) return null;
  const target = (t: number) =>
    realExpensesAt(input.expenses, t, input.inflation, input.healthcareInflation) / withdrawalRate;
  if (!(input.expenses.total > 0)) return null;
  const r = monthlyRate(netReturn(input.grossReturn, input.fee));
  let portfolio = Math.max(0, input.accessibleNow);
  let contribution = Math.max(0, input.monthlyContribution);
  const months = Math.round((maxAge - input.ageNow) * 12);
  const h = input.housing;
  let override = h?.investOverride ? Math.max(0, h.investOverride.monthly) : 0;
  // Housing still to be paid after a month (today's dollars, net of money coming back): retiring
  // then means the portfolio must also cover it, so it is added to the FIRE number.
  const owed = housingOwedAfter(h, input.inflation, months);
  const owedNow = h ? -((h.oneOff[0] ?? 0) + (h.recurring[0] ?? 0)) + (owed[0] ?? 0) : 0;
  if (portfolio >= Math.max(0, target(0) + owedNow)) return round1(input.ageNow);
  for (let m = 0; m < months; m++) {
    const overridden = h?.investOverride != null && m >= h.investOverride.fromMonth;
    const flow = (h?.oneOff[m] ?? 0) + (overridden ? 0 : (h?.recurring[m] ?? 0));
    portfolio = Math.max(0, portfolio * (1 + r) + (overridden ? override : contribution) + flow);
    const t = (m + 1) / 12;
    if (portfolio / Math.pow(1 + input.inflation, t) >= Math.max(0, target(t) + owed[m]!)) {
      return round1(input.ageNow + t);
    }
    if ((m + 1) % 12 === 0) {
      contribution *= 1 + input.contributionGrowth;
      override *= 1 + input.contributionGrowth;
    }
  }
  return null;
}

/** owed[m] = housing cash still due after month m, in today's dollars (positive = to pay). */
function housingOwedAfter(h: FireSimHousing | undefined, inflation: number, months: number): number[] {
  const owed = new Array<number>(months).fill(0);
  if (!h) return owed;
  const len = Math.max(h.oneOff.length, h.recurring.length);
  let acc = 0;
  for (let j = len - 1; j >= 0; j--) {
    if (j < months) owed[j] = acc;
    acc -= ((h.oneOff[j] ?? 0) + (h.recurring[j] ?? 0)) / Math.pow(1 + inflation, j / 12);
  }
  return owed;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
