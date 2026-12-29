import type { AutoCategory } from "@/lib/expenses/auto-category-ids";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import type { Expense } from "@/lib/savings/types";
import { insuranceDueDay, insurancePremiumDue } from "@/lib/insurance/policy";
import { prefillSpentAt } from "@/lib/recurring/prefill";
import {
  findPaymentForSource,
  isLoanActiveInMonth,
  type RecurringPaymentInfo,
} from "@/lib/recurring/status";
import type {
  BnplPlan,
  IlpPolicy,
  InsurancePolicy,
  Loan,
  RecurringInvestment,
  RecurringSubscription,
} from "@/lib/types";

export type RecurringRow = {
  kind: AutoCategory;
  sourceId: string;
  name: string;
  amount: number;
  deductionDay: number | null;
  suggestedSpentAt: string;
  defaultFinancialAccountId: string | null;
  defaultAccountName: string | null;
  /** How the item is charged when paid by card; only subscriptions store one. */
  defaultPaymentChannel: PaymentChannel | null;
  fundId: string | null;
  fundName: string | null;
  /** Set only for kind "bnpl" — months paid before this payment, and total tenure. */
  bnplMonthsPaid: number | null;
  bnplTenureMonths: number | null;
  paid: boolean;
  payment: RecurringPaymentInfo | null;
};

function rowFromSource(
  kind: AutoCategory,
  sourceId: string,
  name: string,
  amount: number,
  deductionDay: number | undefined,
  defaultFinancialAccountId: string | null | undefined,
  ym: string,
  expenses: Expense[],
  accountNames: Map<string, string>,
  fundId: string | null = null,
  fundNames: Map<string, string> = new Map(),
  bnplMonthsPaid: number | null = null,
  bnplTenureMonths: number | null = null,
  defaultPaymentChannel: PaymentChannel | null = null
): RecurringRow {
  const day = deductionDay && deductionDay >= 1 && deductionDay <= 31 ? deductionDay : null;
  const payment = findPaymentForSource(expenses, kind, sourceId, accountNames);
  const accountId = defaultFinancialAccountId ?? null;
  return {
    kind,
    sourceId,
    name,
    amount,
    deductionDay: day,
    suggestedSpentAt: prefillSpentAt(ym, day),
    defaultFinancialAccountId: accountId,
    defaultAccountName: accountId ? accountNames.get(accountId) ?? null : null,
    defaultPaymentChannel,
    fundId,
    fundName: fundId ? fundNames.get(fundId) ?? null : null,
    bnplMonthsPaid,
    bnplTenureMonths,
    paid: Boolean(payment),
    payment,
  };
}

export function buildRecurringRows(
  ym: string,
  loans: Loan[],
  insurance: InsurancePolicy[],
  ilp: IlpPolicy[],
  subscriptions: RecurringSubscription[],
  investments: RecurringInvestment[],
  expenses: Expense[],
  accountNames: Map<string, string>,
  fundNames: Map<string, string> = new Map(),
  bnplPlans: BnplPlan[] = []
): RecurringRow[] {
  const rows: RecurringRow[] = [];

  for (const l of loans) {
    if (!l.id || !isLoanActiveInMonth(l.end, ym) || l.monthly <= 0) continue;
    rows.push(
      rowFromSource(
        "debt",
        l.id,
        l.name || "Loan",
        l.monthly,
        l.deductionDay,
        l.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames
      )
    );
  }

  for (const p of insurance) {
    const premium = insurancePremiumDue(p, ym);
    if (!p.id || premium <= 0) continue;
    rows.push(
      rowFromSource(
        "insurance",
        p.id,
        p.name || p.insurer || "Insurance",
        premium,
        insuranceDueDay(p),
        p.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames
      )
    );
  }

  for (const p of ilp) {
    if (!p.id || p.monthlyPremium <= 0) continue;
    const label = [p.insurer, p.planName].filter(Boolean).join(" — ") || "ILP";
    rows.push(
      rowFromSource(
        "ilp",
        p.id,
        label,
        p.monthlyPremium,
        p.deductionDay,
        p.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames
      )
    );
  }

  for (const s of subscriptions) {
    if (!s.id || s.amount <= 0) continue;
    rows.push(
      rowFromSource(
        "subscription",
        s.id,
        s.name || "Subscription",
        s.amount,
        s.deductionDay,
        s.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames,
        null,
        undefined,
        null,
        null,
        s.paymentChannel ?? null
      )
    );
  }

  for (const inv of investments) {
    if (!inv.id || inv.amount <= 0) continue;
    rows.push(
      rowFromSource(
        "invest",
        inv.id,
        inv.name || "Recurring invest",
        inv.amount,
        inv.deductionDay,
        inv.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames,
        inv.fundId,
        fundNames
      )
    );
  }

  for (const plan of bnplPlans) {
    if (!plan.id || plan.amount <= 0 || plan.monthsPaid >= plan.tenureMonths) continue;
    rows.push(
      rowFromSource(
        "bnpl",
        plan.id,
        plan.name || "Buy Now Pay Later",
        plan.amount,
        plan.deductionDay,
        plan.defaultFinancialAccountId,
        ym,
        expenses,
        accountNames,
        null,
        fundNames,
        plan.monthsPaid,
        plan.tenureMonths
      )
    );
  }

  return rows;
}
