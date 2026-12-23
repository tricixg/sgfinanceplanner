export type CardStatementRow = {
  id: string;
  creditCardId: string;
  creditCardKey: string;
  cardName: string;
  statementCloseDate: string;
  cycleStartDate: string;
  cycleEndDate: string;
  paymentDueDate: string;
  carriedForwardIn: number;
  /** The amount to pay (after cashback). */
  actualAmount: number | null;
  amountIncludesPriorBalance: boolean;
  /** Statement amount is keyed in before cashback (statements from Dec 2026). */
  amountBeforeCashback: boolean;
  /** Statement due as keyed in, before cashback (amountBeforeCashback rows). */
  statementAmount: number | null;
  minimumDue: number | null;
  trackedAmount: number;
  amountPaid: number;
  interestAccrued: number;
  paidAt: string | null;
  paymentFinancialAccountId: string | null;
  paymentSavingsTransactionId: string | null;
};

export type CardStatementComputed = CardStatementRow & {
  /** Cashback credited on this statement (card_cashback); null = not entered yet. */
  cashbackAmount: number | null;
  /** Bank amount not explained by tracked spend (cashback added back, since the bank
   * total already has it taken off). */
  untrackedAmount: number | null;
  outstandingBalance: number;
  /** Interest-free balance transfer within the outstanding balance. */
  balanceTransferPortion: number;
  /** Balance transfer (principal and fee) logged as card spend within `trackedAmount`. */
  balanceTransferSpend?: number;
  isOverdue: boolean;
  isClosed: boolean;
};

export type OpenCycleEstimate = {
  creditCardId: string;
  creditCardKey: string;
  cardName: string;
  statementCloseDate: string;
  cycleStartDate: string;
  cycleEndDate: string;
  carriedForward: number;
  newSpend: number;
  /** Interest-free balance transfer (principal and fee) logged as spend within `newSpend`. */
  balanceTransferSpend?: number;
  interestEstimate: number;
  estimatedTotal: number;
  daysLeftInCycle: number;
};

export type StatementCycleNavigation = {
  cycleOffset: number;
  canGoOlder: boolean;
  canGoNewer: boolean;
  /** Statement batch month shown in the table, e.g. "June 2026". */
  batchMonthLabel: string;
  oldestCloseDate: string | null;
  newestCloseDate: string | null;
};

export type CardStatementsBundle = {
  configured: boolean;
  statements: CardStatementComputed[];
  openCycles: OpenCycleEstimate[];
  navigation?: StatementCycleNavigation;
};
