import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COMPUTED_BNPL_LABEL,
  COMPUTED_DEBT_LABEL,
  COMPUTED_ILP_LABEL,
  COMPUTED_INSURANCE_LABEL,
  COMPUTED_SUBSCRIPTION_LABEL,
} from "@/lib/finance/budget";
import type { AutoCategory } from "@/lib/expenses/auto-category-ids";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import { callLedgerRpc } from "@/lib/supabase/rpc";

export type AutoPaymentPayload = {
  autoCategory: AutoCategory;
  loanId?: string;
  insurancePolicyId?: string;
  ilpPolicyId?: string;
  subscriptionId?: string;
  investmentId?: string;
  bnplId?: string;
  amount: number;
  spentAt: string;
  spentTime?: string;
  note?: string;
  financialAccountId?: string;
  /** How a card payment was made, for reward caps. */
  paymentChannel?: PaymentChannel;
};

export function autoPaymentCategoryLabel(autoCategory: AutoCategory): string {
  if (autoCategory === "debt") return COMPUTED_DEBT_LABEL;
  if (autoCategory === "insurance") return COMPUTED_INSURANCE_LABEL;
  if (autoCategory === "ilp") return COMPUTED_ILP_LABEL;
  if (autoCategory === "invest") return "Invest";
  if (autoCategory === "bnpl") return COMPUTED_BNPL_LABEL;
  return COMPUTED_SUBSCRIPTION_LABEL;
}

export function validateAutoPaymentPayload(body: {
  autoCategory?: string;
  loanId?: string;
  insurancePolicyId?: string;
  ilpPolicyId?: string;
  subscriptionId?: string;
  investmentId?: string;
  bnplId?: string;
}): { ok: true; autoCategory: AutoCategory } | { ok: false; error: string } {
  const autoCategory = body.autoCategory;
  if (
    autoCategory !== "debt" &&
    autoCategory !== "insurance" &&
    autoCategory !== "ilp" &&
    autoCategory !== "subscription" &&
    autoCategory !== "invest" &&
    autoCategory !== "bnpl"
  ) {
    return {
      ok: false,
      error: "autoCategory must be debt, insurance, ilp, subscription, invest, or bnpl",
    };
  }
  if (autoCategory === "debt" && !body.loanId) {
    return { ok: false, error: "loanId required for debt payments" };
  }
  if (autoCategory === "insurance" && !body.insurancePolicyId) {
    return { ok: false, error: "insurancePolicyId required for insurance payments" };
  }
  if (autoCategory === "ilp" && !body.ilpPolicyId) {
    return { ok: false, error: "ilpPolicyId required for ILP payments" };
  }
  if (autoCategory === "subscription" && !body.subscriptionId) {
    return { ok: false, error: "subscriptionId required for subscription payments" };
  }
  if (autoCategory === "invest" && !body.investmentId) {
    return { ok: false, error: "investmentId required for invest payments" };
  }
  if (autoCategory === "bnpl" && !body.bnplId) {
    return { ok: false, error: "bnplId required for bnpl payments" };
  }
  return { ok: true, autoCategory };
}

export async function verifyFinancialAccount(
  supabase: SupabaseClient,
  userId: string,
  financialAccountId: string
): Promise<boolean> {
  const acct = await loadFinancialAccount(supabase, userId, financialAccountId);
  return Boolean(acct);
}

export type FinancialAccountInfo = {
  id: string;
  accountType: "cash" | "credit_card";
  savingsAccountId: string | null;
  name: string;
};

export async function loadFinancialAccount(
  supabase: SupabaseClient,
  userId: string,
  financialAccountId: string
): Promise<FinancialAccountInfo | null> {
  const { data } = await supabase
    .from("financial_accounts")
    .select("id, account_type, savings_account_id, name")
    .eq("id", financialAccountId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;

  const accountType =
    data.account_type === "credit_card" ? "credit_card" : "cash";

  return {
    id: String(data.id),
    accountType,
    savingsAccountId: data.savings_account_id ? String(data.savings_account_id) : null,
    name: String(data.name ?? "").trim(),
  };
}

/** Migration that adds the loan / BNPL / other-loan ledger functions. */
export const LOAN_LEDGER_MIGRATION = "072_loan_ledger_functions.sql";

/** outstanding = max(0, outstanding + delta) in one atomic database update. */
export async function adjustLoanOutstanding(
  supabase: SupabaseClient,
  userId: string,
  loanId: string,
  delta: number
): Promise<{ ok: true; outstanding: number } | { ok: false; error: string }> {
  try {
    const outstanding = await callLedgerRpc<number>(
      supabase,
      "ledger_adjust_loan_outstanding",
      { p_user_id: userId, p_loan_id: loanId, p_delta: delta },
      LOAN_LEDGER_MIGRATION
    );
    console.info("[auto-payment] loan outstanding adjusted", { userId, loanId });
    return { ok: true, outstanding: Number(outstanding) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message !== "Loan not found") {
      console.error("[auto-payment] loan outstanding update failed", message);
    }
    return { ok: false, error: message };
  }
}

export async function verifyAutoPaymentSource(
  supabase: SupabaseClient,
  userId: string,
  autoCategory: AutoCategory,
  sourceId: string
): Promise<boolean> {
  if (autoCategory === "debt") {
    const { data } = await supabase
      .from("loans")
      .select("id")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }
  if (autoCategory === "insurance") {
    const { data } = await supabase
      .from("insurance_policies")
      .select("id")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }
  if (autoCategory === "ilp") {
    const { data } = await supabase
      .from("ilp_policies")
      .select("id")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }
  if (autoCategory === "invest") {
    const { data } = await supabase
      .from("recurring_investments")
      .select("id")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }
  if (autoCategory === "bnpl") {
    const { data } = await supabase
      .from("bnpl_plans")
      .select("id")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }
  const { data } = await supabase
    .from("recurring_subscriptions")
    .select("id")
    .eq("id", sourceId)
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(data);
}

export type LinkedCategory = { budgetLineId: string; category: string };

const LINKABLE_KINDS: AutoCategory[] = ["subscription", "invest"];

export function autoPaymentInsertRow(
  userId: string,
  payload: AutoPaymentPayload,
  linkedCategory?: LinkedCategory | null,
  fundId?: string | null
): Record<string, unknown> {
  const link = LINKABLE_KINDS.includes(payload.autoCategory) ? linkedCategory ?? null : null;
  const row: Record<string, unknown> = {
    user_id: userId,
    amount: payload.amount,
    category: link?.category ?? autoPaymentCategoryLabel(payload.autoCategory),
    auto_category: payload.autoCategory,
    spent_at: payload.spentAt,
    spent_time: payload.spentTime ?? null,
    note: payload.note ?? "",
    budget_line_id: link?.budgetLineId ?? null,
    loan_id: null,
    insurance_policy_id: null,
    ilp_policy_id: null,
    subscription_id: null,
    investment_id: null,
    bnpl_id: null,
    fund_id: null,
    financial_account_id: payload.financialAccountId ?? null,
    entry_source: "recurring",
  };
  if (payload.paymentChannel) row.payment_channel = payload.paymentChannel;
  if (payload.autoCategory === "debt") row.loan_id = payload.loanId;
  if (payload.autoCategory === "insurance") row.insurance_policy_id = payload.insurancePolicyId;
  if (payload.autoCategory === "ilp") row.ilp_policy_id = payload.ilpPolicyId;
  if (payload.autoCategory === "subscription") row.subscription_id = payload.subscriptionId;
  if (payload.autoCategory === "invest") {
    row.investment_id = payload.investmentId;
    row.fund_id = fundId ?? null;
  }
  if (payload.autoCategory === "bnpl") row.bnpl_id = payload.bnplId;
  return row;
}

export function sourceIdFromPayload(payload: AutoPaymentPayload): string {
  if (payload.autoCategory === "debt") return payload.loanId!;
  if (payload.autoCategory === "insurance") return payload.insurancePolicyId!;
  if (payload.autoCategory === "ilp") return payload.ilpPolicyId!;
  if (payload.autoCategory === "invest") return payload.investmentId!;
  if (payload.autoCategory === "bnpl") return payload.bnplId!;
  return payload.subscriptionId!;
}
