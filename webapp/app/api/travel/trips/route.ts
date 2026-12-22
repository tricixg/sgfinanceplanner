import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { ensureTravelBudgetLine } from "@/lib/travel/budget-line";
import { formatTravelExpenseNote } from "@/lib/travel/notes";
import { buildTravelTripSummaries } from "@/lib/travel/summary";
import {
  createTrip,
  listTravelExpensesForTrips,
  listTripsForYear,
  loadNextTrip,
  loadSplitsForExpenses,
} from "@/lib/travel/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";
import { sgtParts } from "@/lib/time/sgt";

export const GET = withRequestId(async function GET(req: NextRequest) {
  try {
    if (!isSupabaseAuthConfigured()) {
      return NextResponse.json({
        configured: false,
        items: [],
        totals: { budgeted: 0, spent: 0 },
        nextTrip: null,
      });
    }
    const auth = await requireSessionUser();
    if ("response" in auth) return auth.response;
    const userId = auth.user.id;
    const { searchParams } = new URL(req.url);
    const year = Number(searchParams.get("year") ?? new Date().getFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return NextResponse.json({ error: "Invalid year" }, { status: 400 });
    }

    const supabase = await createAuthedSupabaseClient();
    // The budget-line ensure and the trips are independent. Expenses are matched to
    // trips by note prefix with no date window (a 2027 trip's flights may be dated
    // 2026), so they need the trips; budgets need the trip ids and splits the expense ids.
    const p = sgtParts();
    const today = `${p.year}-${p.month}-${p.day}`;
    const [, trips, nextTrip] = await Promise.all([
      ensureTravelBudgetLine(supabase, userId),
      listTripsForYear(supabase, userId, year),
      loadNextTrip(supabase, userId, today),
    ]);
    const tripIds = trips.map((t) => t.id);
    const [{ data: budgetRows, error: budgetErr }, expenses] = await Promise.all([
      supabase
        .from("travel_trip_budgets")
        .select("*")
        .eq("user_id", userId)
        .in("trip_id", tripIds.length ? tripIds : ["00000000-0000-0000-0000-000000000000"]),
      listTravelExpensesForTrips(supabase, userId, trips),
    ]);
    if (budgetErr) {
      return apiError("api/travel/trips", budgetErr);
    }
    const splitMap = await loadSplitsForExpenses(
      supabase,
      userId,
      expenses.map((e) => e.id)
    );
    const budgets = (budgetRows ?? []).map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      tripId: String(r.trip_id),
      subCategory: String(r.sub_category ?? ""),
      budgetAmount: Number(r.budget_amount ?? 0),
      sortOrder: Number(r.sort_order ?? 0),
    }));
    const items = buildTravelTripSummaries(trips, budgets, expenses, splitMap);
    const totals = {
      budgeted: items.reduce((sum, t) => sum + t.budgeted, 0),
      spent: items.reduce((sum, t) => sum + t.spent, 0),
    };
    return NextResponse.json({ configured: true, items, totals, nextTrip, today });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load travel trips";
    console.error("[api/travel/trips] GET failed", msg);
    return apiError("api/travel/trips", msg, { fallback: "Failed to load travel trips" });
  }
});

export const POST = withRequestId(async function POST(req: NextRequest) {
  try {
    if (!isSupabaseAuthConfigured()) {
      return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
    }
    const auth = await requireSessionUser();
    if ("response" in auth) return auth.response;
    const userId = auth.user.id;
    let body: {
      name?: string;
      country?: string;
      startDate?: string;
      endDate?: string;
    };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const name = String(body.name ?? "").trim();
    const country = String(body.country ?? "").trim();
    const startDate = String(body.startDate ?? "").slice(0, 10);
    const endDate = String(body.endDate ?? "").slice(0, 10);
    if (!name || !country || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return NextResponse.json({ error: "name, country, startDate, endDate required" }, { status: 400 });
    }
    if (endDate < startDate) {
      return NextResponse.json({ error: "End date must be on/after start date" }, { status: 400 });
    }
    const supabase = await createAuthedSupabaseClient();
    await ensureTravelBudgetLine(supabase, userId);
    const item = await createTrip(supabase, userId, { name, country, startDate, endDate });
    console.info("[api/travel/trips] created", {
      userId,
      tripId: item.id,
      noteExample: formatTravelExpenseNote(item.name, "misc"),
    });
    return NextResponse.json({ item });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to create trip";
    console.error("[api/travel/trips] POST failed", msg);
    return apiError("api/travel/trips", msg, { fallback: "Failed to create trip" });
  }
});
