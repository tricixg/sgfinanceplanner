import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { currentYm } from "@/lib/finance/helpers";
import { DEFAULT_ANALYTICS_MONTHS, monthRangeForWindow } from "@/lib/spending/analytics";
import { buildIncomeAnalytics, type LeanDepositRow } from "@/lib/income/analytics";
import { loadIncomeCategories } from "@/lib/income/load";
import { CASHBACK_INCOME_SLUG } from "@/lib/income/types";
import { loadCashbackRows } from "@/lib/credit-cards/cashback";
import { loadCreditCards } from "@/lib/credit-cards/load";
import { loadAccountsBundle } from "@/lib/savings/load-accounts";
import {
  savingsOccurredAtLowerBound,
  savingsOccurredAtUpperBoundExclusive,
} from "@/lib/transactions/date-range";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type DepositDbRow = {
  amount: unknown;
  occurred_at: unknown;
  income_category_id: unknown;
  account_id: unknown;
  source_record_id: unknown;
};

export const GET = withRequestId(async function GET(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const { searchParams } = new URL(req.url);
  const throughYm = searchParams.get("throughYm") ?? currentYm();
  if (!/^\d{4}-\d{2}$/.test(throughYm)) {
    return NextResponse.json({ error: "Invalid throughYm (use YYYY-MM)" }, { status: 400 });
  }

  const monthsParam = Number(searchParams.get("months") ?? DEFAULT_ANALYTICS_MONTHS);
  const months = Number.isFinite(monthsParam)
    ? Math.max(1, Math.min(24, Math.floor(monthsParam)))
    : DEFAULT_ANALYTICS_MONTHS;
  const window = monthRangeForWindow(throughYm, months);

  const started = Date.now();
  const supabase = await createAuthedSupabaseClient();

  const [depositsRes, categories, accountsBundle, cashbackRes, cards] = await Promise.all([
    // Paged: PostgREST silently truncates at 1,000 rows (DATA-004).
    fetchAllRows<DepositDbRow>((from, to) =>
      supabase
        .from("savings_transactions")
        .select("amount, occurred_at, income_category_id, account_id, source_record_id")
        .eq("user_id", user.id)
        .eq("kind", "deposit")
        .not("income_category_id", "is", null)
        .gte("occurred_at", savingsOccurredAtLowerBound(window.from))
        .lt("occurred_at", savingsOccurredAtUpperBoundExclusive(window.to))
        .order("occurred_at")
        .order("id")
        .range(from, to)
    ).catch((e: unknown) => e as Error),
    loadIncomeCategories(supabase, user.id),
    loadAccountsBundle(supabase, user.id),
    loadCashbackRows(supabase, user.id, { from: window.from, to: window.to }).catch((e: unknown) => e as Error),
    loadCreditCards(supabase, user.id),
  ]);

  if (depositsRes instanceof Error) {
    console.error("[api/income/analytics] deposits load failed", depositsRes.message);
    return apiError("api/income/analytics", depositsRes);
  }

  if (cashbackRes instanceof Error) {
    console.error("[api/income/analytics] cashback load failed", cashbackRes.message);
    return apiError("api/income/analytics", cashbackRes);
  }

  const deposits: LeanDepositRow[] = depositsRes.map((row) => ({
    amount: Number(row.amount ?? 0),
    occurredAt: String(row.occurred_at ?? ""),
    incomeCategoryId: row.income_category_id ? String(row.income_category_id) : null,
    accountId: row.account_id ? String(row.account_id) : null,
    sourceRecordId: row.source_record_id ? String(row.source_record_id) : null,
  }));

  // Card cashback counts as "Cashback" income, shown against the card it was credited on.
  const cashbackCategoryId =
    categories.find((c) => c.slug === CASHBACK_INCOME_SLUG)?.id ?? null;
  if (cashbackCategoryId) {
    for (const r of cashbackRes) {
      deposits.push({
        amount: r.amount,
        occurredAt: r.creditedAt,
        incomeCategoryId: cashbackCategoryId,
        accountId: r.creditCardId,
        sourceRecordId: null,
      });
    }
  }

  const sharedInput = {
    throughYm,
    months,
    deposits,
    categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
    accounts: [
      ...accountsBundle.accounts.map((a) => ({ id: a.id, name: a.name })),
      ...cards.map((c) => ({ id: c.id, name: c.name })),
    ],
  };

  const analytics = buildIncomeAnalytics(sharedInput);
  const analyticsTrueIncome = buildIncomeAnalytics({
    ...sharedInput,
    excludeReimbursements: true,
  });

  const ms = Date.now() - started;
  console.info("[api/income/analytics] built", {
    userId: user.id,
    months: analytics.months.length,
    depositRows: deposits.length,
    ms,
  });

  return NextResponse.json({ configured: true, analytics, analyticsTrueIncome });
});
