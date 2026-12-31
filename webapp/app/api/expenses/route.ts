import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import {
  autoPaymentInsertRow,
  sourceIdFromPayload,
  validateAutoPaymentPayload,
  verifyAutoPaymentSource,
  verifyFinancialAccount,
  type AutoPaymentPayload,
} from "@/lib/expenses/auto-payment";
import { loadBudgetLineRowsForMonth } from "@/lib/budget/load";
import {
  isExpenseBudgetType,
  resolveBudgetLineId,
} from "@/lib/expenses/budget-match";
import { mapExpense } from "@/lib/savings/db-mappers";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { planExpenseLedger, type ExpenseLedgerPlan } from "@/lib/expenses/ledger-sync";
import { createExpenseWithLedger } from "@/lib/expenses/expense-write";
import { nextBudgetMonth } from "@/lib/expenses/budget-month";
import { isPaymentChannel } from "@/lib/expenses/payment-channel";
import { parseClientRequestId } from "@/lib/api/idempotency";
import type { Expense } from "@/lib/savings/types";
import { sgtNowTimeHms, sgtSpentAtToIso, sgtTodayYmd } from "@/lib/time/sgt";
import { withRequestId } from "@/lib/api/with-request-id";
import { verifyTaxInstalment } from "@/lib/tax/load";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function toYmdOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return trimmed;
}

function toTimeOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  return null;
}

/** The expense as it will be inserted — what the ledger plan is derived from. */
function draftExpense(row: Record<string, unknown>): Expense {
  return mapExpense({ id: "", created_at: "", ...row });
}

export const GET = withRequestId(async function GET(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, items: [], nextCursor: null });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const offset = Math.max(
    0,
    parseInt(searchParams.get("offset") ?? "0", 10) || 0
  );
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, parseInt(searchParams.get("limit") ?? String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT)
  );

  const supabase = await createAuthedSupabaseClient();
  let query = supabase
    .from("expenses")
    .select("*", { count: "exact" })
    .eq("user_id", user.id)
    .order("spent_at", { ascending: false })
    .order("spent_time", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (from) query = query.gte("spent_at", from);
  if (to) query = query.lte("spent_at", to);

  const { data: rows, error, count } = await query;

  if (error) {
    console.error("[api/expenses] GET failed", error.message);
    return apiError("api/expenses", error);
  }

  const page = rows ?? [];
  const total = count ?? 0;
  const nextOffset = offset + page.length < total ? offset + page.length : null;

  console.info("[api/expenses] GET", {
    userId: user.id,
    count: page.length,
    offset,
    total,
  });

  return NextResponse.json({
    configured: true,
    items: page.map((r) => mapExpense(r)),
    nextOffset,
    total,
  });
});

export const POST = withRequestId(async function POST(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: {
    amount?: number;
    category?: string;
    budgetLineId?: string;
    autoCategory?: string;
    loanId?: string;
    insurancePolicyId?: string;
    ilpPolicyId?: string;
    subscriptionId?: string;
    investmentId?: string;
    bnplId?: string;
    /** Income tax instalment this payment settles (Tax tracker / Recurring). */
    taxInstalmentId?: string;
    financialAccountId?: string;
    /** How a card expense was paid, for reward caps. */
    paymentChannel?: string;
    spentAt?: string;
    spentTime?: string;
    note?: string;
    /** Count it towards next month's budget (budget expenses only). */
    countNextMonth?: boolean;
    /** Idempotency key, one per submit; a retry returns the original expense. */
    clientRequestId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const amount = typeof body.amount === "number" ? body.amount : NaN;
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: "Valid amount required" }, { status: 400 });
  }

  if (body.paymentChannel != null && !isPaymentChannel(body.paymentChannel)) {
    return NextResponse.json({ error: "Invalid payment type" }, { status: 400 });
  }

  const clientRequestId = parseClientRequestId(body.clientRequestId);
  if (clientRequestId && typeof clientRequestId === "object") {
    return NextResponse.json({ error: clientRequestId.error }, { status: 400 });
  }

  const parsedSpentAt = toYmdOrNull(body.spentAt);
  const spentAt = parsedSpentAt ?? sgtTodayYmd();
  const parsedSpentTime = toTimeOrNull(body.spentTime);
  const spentTime = parsedSpentTime ?? sgtNowTimeHms();
  const occurredAt = sgtSpentAtToIso(spentAt, spentTime);

  const supabase = await createAuthedSupabaseClient();

  if (body.autoCategory) {
    if (!parsedSpentAt) {
      console.info("[api/expenses] auto payment rejected invalid spentAt", {
        userId: user.id,
        autoCategory: body.autoCategory,
        spentAt: body.spentAt ?? null,
      });
      return NextResponse.json(
        { error: "Paid date is required (YYYY-MM-DD)" },
        { status: 400 }
      );
    }

    const validated = validateAutoPaymentPayload(body);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const payload: AutoPaymentPayload = {
      autoCategory: validated.autoCategory,
      loanId: body.loanId,
      insurancePolicyId: body.insurancePolicyId,
      ilpPolicyId: body.ilpPolicyId,
      subscriptionId: body.subscriptionId,
      investmentId: body.investmentId,
      bnplId: body.bnplId,
      amount,
      spentAt,
      spentTime,
      note: body.note,
      financialAccountId: body.financialAccountId,
      paymentChannel: isPaymentChannel(body.paymentChannel) ? body.paymentChannel : undefined,
    };

    const sourceId = sourceIdFromPayload(payload);
    const sourceOk = await verifyAutoPaymentSource(
      supabase,
      user.id,
      validated.autoCategory,
      sourceId
    );
    if (!sourceOk) {
      return NextResponse.json({ error: "Source record not found" }, { status: 404 });
    }

    if (body.financialAccountId) {
      const acctOk = await verifyFinancialAccount(
        supabase,
        user.id,
        body.financialAccountId
      );
      if (!acctOk) {
        return NextResponse.json({ error: "Invalid financial account" }, { status: 400 });
      }
    }

    let linkedCategory: { budgetLineId: string; category: string } | null = null;
    let fundId: string | null = null;
    let investmentName: string | null = null;
    if (validated.autoCategory === "subscription" || validated.autoCategory === "invest") {
      let budgetLineId: string | null = null;
      if (validated.autoCategory === "invest") {
        const { data: source } = await supabase
          .from("recurring_investments")
          .select("name, budget_line_id, fund_id")
          .eq("id", sourceId)
          .eq("user_id", user.id)
          .maybeSingle();
        fundId = source?.fund_id ? String(source.fund_id) : null;
        budgetLineId = source?.budget_line_id ? String(source.budget_line_id) : null;
        investmentName = source?.name ? String(source.name) : null;
      } else {
        const { data: source } = await supabase
          .from("recurring_subscriptions")
          .select("budget_line_id")
          .eq("id", sourceId)
          .eq("user_id", user.id)
          .maybeSingle();
        budgetLineId = source?.budget_line_id ? String(source.budget_line_id) : null;
      }
      if (budgetLineId) {
        const { data: line } = await supabase
          .from("budget_lines")
          .select("category")
          .eq("id", budgetLineId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (line) {
          linkedCategory = { budgetLineId, category: String(line.category ?? "") };
        }
      }
    }

    if (validated.autoCategory === "invest" && !fundId) {
      return NextResponse.json({ error: "Recurring invest item has no fund" }, { status: 400 });
    }

    const insertRow = autoPaymentInsertRow(user.id, payload, linkedCategory, fundId);
    let ledger: ExpenseLedgerPlan | null = null;
    try {
      ledger = await planExpenseLedger(supabase, user.id, draftExpense(insertRow), { occurredAt });
    } catch (e) {
      return apiError("api/expenses", e);
    }

    let expense: Expense;
    let replayed: boolean;
    try {
      // Expense + loan/BNPL/fund adjustment + ledger row: one database
      // transaction, so a failure part-way leaves nothing behind.
      ({ expense, replayed } = await createExpenseWithLedger(supabase, user.id, {
        row: insertRow,
        loanId: validated.autoCategory === "debt" ? body.loanId || null : null,
        bnplId: validated.autoCategory === "bnpl" ? body.bnplId || null : null,
        fund:
          validated.autoCategory === "invest" && fundId
            ? { fundId, note: body.note || `Recurring invest: ${investmentName ?? sourceId}` }
            : null,
        ledger,
        clientRequestId,
      }));
    } catch (e) {
      console.error("[api/expenses] auto payment POST failed", e instanceof Error ? e.message : e);
      return apiError("api/expenses", e);
    }

    console.info("[api/expenses] auto payment POST ok", {
      userId: user.id,
      replayed,
      autoCategory: validated.autoCategory,
      sourceId,
      spentAt,
      financialAccountId: body.financialAccountId ?? null,
    });
    return NextResponse.json({ item: expense });
  }

  const budgetLines = await loadBudgetLineRowsForMonth(supabase, user.id, spentAt.slice(0, 7));

  const budgetLineId = resolveBudgetLineId(
    budgetLines,
    body.category ?? "",
    body.budgetLineId ?? null
  );

  if (!budgetLineId) {
    return NextResponse.json(
      { error: "budgetLineId or matching budget category required" },
      { status: 400 }
    );
  }

  const budgetLine = budgetLines.find((l) => l.id === budgetLineId);
  if (!budgetLine || !isExpenseBudgetType(budgetLine.lineType)) {
    return NextResponse.json({ error: "Invalid budget category" }, { status: 400 });
  }

  if (body.financialAccountId) {
    const acctOk = await verifyFinancialAccount(
      supabase,
      user.id,
      body.financialAccountId
    );
    if (!acctOk) {
      return NextResponse.json({ error: "Invalid financial account" }, { status: 400 });
    }
  }

  const taxInstalmentId =
    typeof body.taxInstalmentId === "string" && body.taxInstalmentId ? body.taxInstalmentId : null;
  if (taxInstalmentId) {
    const instalment = await verifyTaxInstalment(supabase, user.id, taxInstalmentId);
    if (!instalment) {
      return NextResponse.json({ error: "Tax instalment not found" }, { status: 404 });
    }
    // Paid on another page (or marked paid) since this one loaded: don't pay twice.
    if (instalment.markedPaid) {
      return NextResponse.json({ error: "This instalment is already paid" }, { status: 409 });
    }
    // A retry with the same idempotency key replays below; anything else is a second payment.
    const { data: already } = await supabase
      .from("expenses")
      .select("id, client_request_id")
      .eq("user_id", user.id)
      .eq("tax_instalment_id", taxInstalmentId)
      .limit(1)
      .maybeSingle();
    if (already && (!clientRequestId || already.client_request_id !== clientRequestId)) {
      return NextResponse.json({ error: "This instalment is already paid" }, { status: 409 });
    }
  }

  const insertRow = {
    user_id: user.id,
    amount,
    category: budgetLine.category,
    budget_line_id: budgetLineId,
    spent_at: spentAt,
    spent_time: spentTime,
    note: body.note ?? "",
    financial_account_id: body.financialAccountId ?? null,
    ...(body.paymentChannel ? { payment_channel: body.paymentChannel } : {}),
    ...(taxInstalmentId ? { tax_instalment_id: taxInstalmentId } : {}),
    ...(body.countNextMonth === true && !taxInstalmentId
      ? { budget_month: nextBudgetMonth(spentAt) }
      : {}),
  };
  let ledger: ExpenseLedgerPlan | null = null;
  try {
    ledger = await planExpenseLedger(supabase, user.id, draftExpense(insertRow), { occurredAt });
  } catch (e) {
    return apiError("api/expenses", e);
  }

  let expense: Expense;
  let replayed: boolean;
  try {
    ({ expense, replayed } = await createExpenseWithLedger(supabase, user.id, {
      row: insertRow,
      ledger,
      clientRequestId,
    }));
  } catch (e) {
    console.error("[api/expenses] POST failed", e instanceof Error ? e.message : e);
    return apiError("api/expenses", e);
  }

  console.info("[api/expenses] POST ok", {
    userId: user.id,
    replayed,
    spentAt,
    budgetLineId,
    taxInstalmentId,
    financialAccountId: body.financialAccountId ?? null,
  });
  return NextResponse.json({ item: expense });
});
