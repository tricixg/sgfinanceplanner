export type TaxLine = {
  label: string;
  amount: number;
};

export type TaxDeductionGroup = "donation" | "relief" | "expense";

export type TaxDeductionLine = TaxLine & {
  group: TaxDeductionGroup;
};

export type TaxPaymentMethod = "giro" | "one_time";

/** The expense that paid an instalment. */
export type TaxPaymentInfo = {
  expenseId: string;
  spentAt: string;
  amount: number;
  financialAccountId: string | null;
  accountName: string | null;
};

export type TaxInstalment = {
  id?: string;
  /** 1-based position in the plan. */
  seq: number;
  /** YYYY-MM the instalment is deducted in. */
  dueMonth: string;
  amount: number;
  payment?: TaxPaymentInfo | null;
  /** Marked paid on this date without a transaction (paid outside the app). */
  markedPaidOn?: string | null;
};

export type TaxAssessment = {
  id?: string;
  yearOfAssessment: number;
  incomeLines: TaxLine[];
  deductionLines: TaxDeductionLine[];
  rebate: number;
  /** Tax payable as shown on the notice of assessment. */
  taxPayable: number;
  /** "Tax payable by" date on the notice (YYYY-MM-DD). */
  dueDate: string | null;
  paymentMethod: TaxPaymentMethod;
  deductionDay: number | null;
  defaultFinancialAccountId: string | null;
  /** Budget category payments are logged under (e.g. "Tax & Misc Fees"). */
  budgetCategory: string;
  notes: string;
  instalments: TaxInstalment[];
};

/** An instalment due in a given month, for the Recurring page. */
export type TaxDueRow = {
  assessmentId: string;
  yearOfAssessment: number;
  instalmentId: string;
  seq: number;
  count: number;
  dueMonth: string;
  amount: number;
  deductionDay: number | null;
  defaultFinancialAccountId: string | null;
  budgetCategory: string;
  paymentMethod: TaxPaymentMethod;
  payment: TaxPaymentInfo | null;
  markedPaidOn: string | null;
};
