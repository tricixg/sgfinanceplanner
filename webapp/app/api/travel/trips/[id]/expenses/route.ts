import { apiError } from "@/lib/api/api-error";
import { systemExpenseCategory } from "@/lib/budget/system-lines";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { verifyFinancialAccount } from "@/lib/expenses/auto-payment";
import { syncExpenseLedgerAfterCreate } from "@/lib/expenses/expense-ledger-api";
import { mapExpense } from "@/lib/savings/db-mappers";
import { sgtSpentAtToIso } from "@/lib/time/sgt";
import { parseTravelSpentAtInput } from "@/lib/travel/expense-input";
import { parseSplitBody, resolveAndSaveExpenseSplit } from "@/lib/travel/expense-split-api";
import { formatTravelExpenseNote } from "@/lib/travel/notes";
import { loadTrip, listTripExpenses } from "@/lib/travel/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";
import { undoWrite } from "@/lib/supabase/check-write";

type Params = { params: Promise<{ id: string }> };

export const GET = withRequestId(async function GET(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, items: [] });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const supabase = await createAuthedSupabaseClient();
  const trip = await loadTrip(supabase, auth.user.id, id);
  if (!trip) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const items = await listTripExpenses(supabase, auth.user.id, trip);
  return NextResponse.json({ items });
});

export const POST = withRequestId(async function POST(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  let body: {
    amount?: number;
    spentAt?: string;
    subCategory?: string;
    note?: string;
    financialAccountId?: string;
    split?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const amount = Number(body.amount ?? NaN);
  const subCategory = String(body.subCategory ?? "").trim();
  const { spentAt, spentTime } = parseTravelSpentAtInput(body.spentAt);
  if (!(amount > 0) || !subCategory) {
    return NextResponse.json(
      { error: "amount, spentAt (date/time), and subCategory required" },
      { status: 400 }
    );
  }
  const supabase = await createAuthedSupabaseClient();
  const trip = await loadTrip(supabase, auth.user.id, id);
  if (!trip) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const splitInput = parseSplitBody(body.split);
  const paidByCompanion = splitInput?.paidByCompanionId ?? null;

  let financialAccountId = body.financialAccountId ? String(body.financialAccountId) : null;
  if (paidByCompanion && financialAccountId) {
    return NextResponse.json(
      { error: "Cannot link an account when a companion paid" },
      { status: 400 }
    );
  }
  if (paidByCompanion) {
    financialAccountId = null;
  }
  if (financialAccountId) {
    const ok = await verifyFinancialAccount(supabase, auth.user.id, financialAccountId);
    if (!ok) return NextResponse.json({ error: "Invalid financial account" }, { status: 400 });
  }

  const note = formatTravelExpenseNote(trip.name, subCategory, body.note);
  const occurredAt = sgtSpentAtToIso(spentAt, spentTime);

  const travelCategory = await systemExpenseCategory(supabase, auth.user.id, "travel");
  const { data, error } = await supabase
    .from("expenses")
    .insert({
      user_id: auth.user.id,
      amount,
      ...travelCategory,
      travel_trip_id: trip.id,
      spent_at: spentAt,
      spent_time: spentTime,
      note,
      financial_account_id: financialAccountId,
    })
    .select("*")
    .single();
  if (error) return apiError("api/travel/trips/[id]/expenses", error);

  const expense = mapExpense(data);

  const splitSave = await resolveAndSaveExpenseSplit(
    supabase,
    auth.user.id,
    trip.id,
    expense.id,
    amount,
    splitInput
  );
  if (!splitSave.ok) {
    await undoWrite(
      "api/travel/trips/[id]/expenses",
      supabase.from("expenses").delete().eq("id", expense.id).eq("user_id", auth.user.id),
      { expenseId: expense.id }
    );
    return NextResponse.json({ error: splitSave.error }, { status: 400 });
  }

  const ledgerSync = await syncExpenseLedgerAfterCreate(supabase, auth.user.id, expense, {
    occurredAt,
  });
  if (!ledgerSync.ok) {
    await undoWrite(
      "api/travel/trips/[id]/expenses",
      supabase.from("expenses").delete().eq("id", expense.id).eq("user_id", auth.user.id),
      { expenseId: expense.id }
    );
    return apiError("api/travel/trips/[id]/expenses", ledgerSync.error);
  }

  console.info("[api/travel/trips/[id]/expenses] added", {
    userId: auth.user.id,
    tripId: trip.id,
    expenseId: data.id,
    spentAt,
    spentTime,
    subCategory,
  });
  return NextResponse.json({ item: data });
});
