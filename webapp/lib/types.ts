import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import type { BTOSchemeSelection } from "./finance/bto-schemes";
import type { MilesPlannerPrefs } from "./miles/types";

export type Loan = {
  id?: string;
  name: string;
  /** Display label — kept in sync with linked credit card name. */
  card: string;
  /** Links to CreditCard.id (Debts & Loans → Credit Cards). */
  cardId?: string;
  monthly: number;
  out: number;
  end: string;
  /** Optional first month (YYYY-MM) of the plan; enables the progress bar. */
  start?: string;
  /** Original amount financed. */
  principal?: number;
  /** Total number of monthly instalments. */
  tenureMonths?: number;
  /** Day of month (1–31) when instalment is typically charged. */
  deductionDay?: number;
  /** Default cash or card account for recording payments. */
  defaultFinancialAccountId?: string;
};

export type { CardRewardType, SpendCategory } from "./cards/sg-card-catalog";

export type CreditCardRewardRule = {
  category: string;
  earn: string;
  cap?: string;
};

export type CreditCard = {
  /** Stable key for linking instalment plans from Debts & Loans. */
  id?: string;
  name: string;
  statementDay: number;
  paymentDueDay: number;
  statementAmount: number;
  /** Annual interest rate % p.a. for revolving balance after due date. */
  interestRateApr?: number;
  /** When true, statement breakdown counts linked plan outstanding (out), not only monthly. */
  includeOutstandingOnStatement?: boolean;
  /** Link to [sg-card-catalog] entry; rewards snapshot stored below. */
  catalogId?: string;
  bank?: string;
  rewardType?: import("./cards/sg-card-catalog").CardRewardType;
  rewardHeadline?: string;
  rewardRules?: CreditCardRewardRule[];
  /** Hidden from the card list/statements views but still saved and still counts toward totals. */
  hidden?: boolean;
};

export type HoldingMarket = "SGX" | "US";

export type Holding = {
  /** DB row id — absent until the holding is first saved. */
  id?: string;
  name: string;
  ticker: string;
  market: HoldingMarket;
  qty: number;
  /** User-entered average cost per share (SGD). */
  avgCost: number;
  /** Last live quote or manual price per share (SGD). */
  lastPrice: number;
  lastPriceAt?: string;
  sector: string;
  /** Lifetime sum of dividend payouts recorded for this holding — realized P&L. */
  lifetimeDividends?: number;
  /** Left out of the holdings list (still counted in totals). A holding with dividends is hidden, not deleted. */
  hidden?: boolean;
};

export type PortfolioSnapshot = {
  recordedAt: string;
  totalValue: number;
  totalCost: number;
};

/** Month-end net worth snapshot; `lnw` excludes CPF so the include-CPF toggle can be applied retroactively. */
export type NetWorthSnapshot = {
  month: string;
  lnw: number;
  cpf: number;
};

/** Singapore investment-linked policy (ILP) — insurance + unit-linked funds. */
export type IlpPolicy = {
  id?: string;
  insurer: string;
  planName: string;
  policyNo: string;
  premiumType: "regular" | "single";
  /** front-end: low allocation early years; back-end: 100% units but surrender fees; single: lump sum */
  loadingType: "front-end" | "back-end" | "single";
  monthlyPremium: number;
  /** Welcome / allocation bonus credited at policy start (SGD) — lowers net premiums for profit. */
  initialBonus: number;
  accountValue: number;
  /** % of premium used to buy units this policy year (allocation rate) */
  premiumAllocationPct: number;
  /** Minimum investment / lock-in end (YYYY-MM) */
  lockInEndYm: string;
  policyStartYm: string;
  /** Back-end loaded: surrender charge period end (YYYY-MM) */
  surrenderChargeEndYm: string;
  insuranceCover: number;
  funds: string;
  freeFundSwitchesPerYear: number;
  notes: string;
  /** Day of month (1–31) when premium is typically charged. */
  deductionDay?: number;
  defaultFinancialAccountId?: string;
};

export type InsuranceFrequency = "monthly" | "quarterly" | "half_yearly" | "yearly";
export type InsurancePolicyType = "term" | "critical" | "accident" | "health" | "life" | "other";
export type InsuranceBenefitKind =
  | "death"
  | "disability"
  | "critical"
  | "accident"
  | "medical"
  | "other";
export type InsuranceBenefit = { kind: InsuranceBenefitKind; label: string; amount: number };

/**
 * Non-ILP insurance (term, PA, CI, etc.) — premiums flow to Budget & Savings.
 * The optional policy details (migration 110) are `null` when cleared. `undefined` means the
 * sender does not know the field (an old tab), and the save leaves it untouched.
 */
export type InsurancePolicy = {
  id?: string;
  name: string;
  insurer: string;
  /**
   * What Budget counts each month: the premium spread over its billing period, or 0 when the
   * policy has ended or its premium is paid through an instalment plan under Debts & Loans.
   * Set by `withBudgetPremium`.
   */
  monthlyPremium: number;
  notes: string;
  /** Day of month (1–31) when premium is typically charged. */
  deductionDay?: number;
  defaultFinancialAccountId?: string;
  policyNo?: string;
  policyType?: InsurancePolicyType;
  ended?: boolean;
  /** YYYY-MM-DD; non-monthly premiums fall due counting from here. */
  startDate?: string | null;
  endDate?: string | null;
  premiumEndDate?: string | null;
  frequency?: InsuranceFrequency;
  /** Amount billed each time. Null on policies saved before the details existed. */
  premiumAmount?: number | null;
  /** Known future price, e.g. when an introductory discount ends. */
  premiumChangeOn?: string | null;
  premiumChangeAmount?: number | null;
  /** Total paid before the policy was added to the app; null works it out from the due dates. */
  paidBeforeAmount?: number | null;
  /** Loan.id of the card instalment plan that is paying this premium. */
  instalmentLoanId?: string | null;
  benefits?: InsuranceBenefit[];
};

export type RecurringSubscription = {
  id?: string;
  name: string;
  amount: number;
  notes: string;
  deductionDay?: number;
  defaultFinancialAccountId?: string;
  endMonth?: string;
  /** Optional link to an existing budget category (BudgetItem.id). */
  budgetLineId?: string;
  /** How it is charged when paid by card; prefills each payment, for reward caps. */
  paymentChannel?: PaymentChannel;
};

/** Recurring contribution into an investment fund — like RecurringSubscription,
 *  but always routes into a specific fund on payment. */
export type RecurringInvestment = {
  id?: string;
  name: string;
  amount: number;
  notes: string;
  deductionDay?: number;
  defaultFinancialAccountId?: string;
  endMonth?: string;
  /** Optional link to an existing budget category (BudgetItem.id), usually type "invest". */
  budgetLineId?: string;
  /** Required — which investment_funds row this grows on payment. */
  fundId: string;
};

/** Buy Now Pay Later — a fixed-tenure instalment purchase. Unlike
 *  RecurringSubscription, it has a known total and ends once monthsPaid
 *  reaches tenureMonths. */
export type BnplPlan = {
  id?: string;
  name: string;
  totalAmount: number;
  tenureMonths: number;
  /** Monthly instalment amount. */
  amount: number;
  monthsPaid: number;
  deductionDay?: number;
  defaultFinancialAccountId?: string;
  /** ISO timestamp the plan was added — read-only, used to keep it out of earlier months' budgets. */
  createdAt?: string;
};

/** Budget lines the app files spending under itself (`budget_lines.system_key`). */
export type BudgetSystemKey = "travel" | "tax_misc";

export type BudgetItem = {
  id?: string;
  /** Set by the server on the app's own lines; survives a rename. Not sent with a save. */
  systemKey?: BudgetSystemKey;
  cat: string;
  amt: number;
  type: "fixed" | "spend" | "save" | "invest";
  /** Save this month's amount below the linked-recurring floor (e.g. the recurring cost is
   *  reimbursed). Sent with a save, not stored: a saved amount under its floor implies it. */
  ignoreFloor?: boolean;
};

/** Savings / cash account — local JSON or legacy; cloud uses user_savings_accounts. */
export type SavingsAccount = {
  name: string;
  balance: number;
  notes: string;
  /** Count toward Savings tab totals (always true for legacy rows). */
  includeInSavings?: boolean;
};

export type Goal = {
  name: string;
  target: number;
  /** Progress toward goal (not used for total cash — see accounts on ME). */
  saved: number;
  by: string;
  where: string;
};

/** Loan taken at BTO key collection. */
export type BtoLoanType = "hdb" | "bank";

/** OA growth projection source for the BTO planner's payment waterfall. */
export type BtoOAGrowthMode = "salary" | "manual" | "contributions";

/** Persisted BTO Planner inputs (schemes, salaries, flat assumptions). */
export type BtoPlannerPrefs = {
  /** BTO project name, e.g. "Tengah Garden Walk". */
  projectName: string;
  /** The flat's unit address, e.g. "#05-12 123A Example St S(123123)"; "" = not set. */
  address: string;
  price: number;
  rate: number;
  tenure: number;
  yrsToKeys: number;
  applicationYm: string;
  /** Months from booking to Agreement for Lease. */
  monthsToAFL: number;
  /** Option fee paid in cash at booking. */
  optionFee: number;
  /** Legal fee paid in cash at AFL. */
  legalFee: number;
  /** Staggered Downpayment Scheme: 5% @ AFL / 20% @ keys instead of 10% / 15%. */
  staggered: boolean;
  /** Bank/HDB-assessed max loan amount (AIP/HLE letter); 0 = not set, use HDB's fixed 75% max LTV. */
  maxLoanEligible: number;
  tSal: number;
  pSal: number;
  pOA: number;
  /** OA growth projection mode, tracked independently for self and partner. */
  tOaGrowthMode: BtoOAGrowthMode;
  pOaGrowthMode: BtoOAGrowthMode;
  /** Manual monthly OA contribution, used when the respective mode === "manual". */
  tOAMonthly: number;
  pOAMonthly: number;
  /** Queue number and total flat supply from the balloting result; 0 = not set. */
  queueNumber: number;
  queueTotal: number;
  /** Actual milestone dates ("YYYY-MM-DD") once known from HDB — "" = not set, use the estimate. */
  bookingDateActual: string;
  aflDateActual: string;
  keysDateActual: string;
  /** HDB's latest possible key collection date ("YYYY-MM-DD") — "" = not set. Used to check whether CPF OA catches up with the key-collection bill if keys come as late as possible. */
  keysDateLatest: string;
  /** Loan taken at key collection: HDB concessionary loan or a bank loan. */
  loanAtKeys: BtoLoanType;
  /** Bank loan interest % p.a. and tenure (years) — used when loanAtKeys === "bank". */
  bankRate: number;
  bankTenure: number;
  /**
   * Minimum occupation period in years, counted from key collection: 5 for Standard flats, 10 for
   * Plus and Prime flats. The flat can't be sold before it ends.
   */
  mopYears: number;
  schemes: BTOSchemeSelection;
};

/**
 * Preferences stored as JSON in `dashboard_state.data.prefs`. Each entry is validated by its
 * owner on read (e.g. `normalizeFirePlan`), so the stored shape is deliberately loose here.
 */
export type DashboardPrefs = {
  /** FIRE planner inputs — see lib/fire/plan.ts. */
  firePlanner?: Record<string, unknown>;
  /** This Month Cashflow lists — see lib/cash-plan/plan.ts. */
  cashPlan?: Record<string, unknown>;
  /** Pages taken out of the menu — see lib/app/hidden-pages.ts. */
  hiddenPages?: string[];
};

export type DashboardState = {
  prefs?: DashboardPrefs;
  monthlySal: number;
  salaryCreditDay: number;
  /** YYYY-MM-DD; drives age-based CPF rates. Empty/absent = unknown (under-35 rates assumed). */
  dateOfBirth?: string;
  /** Frozen insurance / ILP / loan-load figures of finished months, keyed YYYY-MM. */
  computedMonths?: import("./finance/computed-months").ComputedMonthMap;
  /** Budget catalog line ids in creation order; drives per-category chart colours. */
  budgetCategoryOrder?: string[];
  insurancePolicies: InsurancePolicy[];
  accounts: SavingsAccount[];
  oa: number;
  sa: number;
  ma: number;
  ilpPolicies: IlpPolicy[];
  moo: number;
  margin: number;
  cash: number;
  ccDebt: number;
  cashflowStartYm: string;
  holdings: Holding[];
  portfolioHistory: PortfolioSnapshot[];
  budget: BudgetItem[];
  /** Configured monthly budget snapshots (key YYYY-MM). `budget` is the current month's resolved budget. */
  budgetMonths?: Record<string, BudgetItem[]>;
  /** Gross monthly salary recorded per saved month (key YYYY-MM). */
  incomeMonths?: Record<string, number>;
  goals: Goal[];
  loans: Loan[];
  otherLoans: import("./other-loans/types").OtherLoan[];
  creditCards: CreditCard[];
  btoPlanner?: BtoPlannerPrefs;
  milesPlanner?: MilesPlannerPrefs;
};
