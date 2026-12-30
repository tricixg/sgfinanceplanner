import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { withLatency } from "@/lib/test-utils/latency-supabase";
import {
  listTravelExpensesForTrips,
  listTripsForYear,
  loadSplitsForExpenses,
} from "@/lib/travel/load";
import { buildTravelTripSummaries } from "@/lib/travel/summary";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/supabase/authed", () => ({
  createAuthedSupabaseClient: async () => h.client,
}));

import { GET } from "./route";

const trip = (id: string, name: string) => ({
  id,
  user_id: "u1",
  name,
  country: "",
  start_date: "2026-03-01",
  end_date: "2026-03-08",
  status: "planned",
  sort_order: 0,
});
const expense = (id: string, note: string, amount: number, category = "Travel") => ({
  id,
  user_id: "u1",
  category,
  amount,
  note,
  spent_at: "2026-02-10",
});

/** Two trips this year; rows of an older trip ("Bali 2024", not in the year's list) mixed in. */
function seed() {
  return {
    travel_trips: [trip("t1", "Perth 2026"), trip("t2", "Tokyo 2026")],
    budget_lines: [{ id: "bl1", user_id: "u1", category: "Travel", line_type: "spend", sort_order: 0, system_key: "travel" }],
    expenses: [
      expense("e1", "Perth 2026 - Flights", 600),
      expense("e2", "Perth 2026 - Food · dinner", 120),
      expense("e3", "Tokyo 2026 - Accoms", 900),
      expense("e4", "Bali 2024 - Food", 80),
      expense("e5", "Perth 2026 - Flights", 50, "Food"),
      expense("e6", "Groceries", 30),
    ],
    travel_trip_budgets: [
      { id: "b1", user_id: "u1", trip_id: "t1", sub_category: "Flights", budget_amount: 700, sort_order: 0 },
      { id: "b2", user_id: "u1", trip_id: "t2", sub_category: "Accoms", budget_amount: 1000, sort_order: 0 },
      { id: "b9", user_id: "u1", trip_id: "t9", sub_category: "Food", budget_amount: 999, sort_order: 0 },
    ],
    travel_expense_splits: [
      { expense_id: "e2", user_id: "u1", trip_id: "t1", paid_by_companion_id: null },
      { expense_id: "e4", user_id: "u1", trip_id: "t9", paid_by_companion_id: null },
    ],
    travel_expense_split_shares: [
      { id: "s1", expense_id: "e2", user_id: "u1", companion_id: "c1", share_amount: 60 },
      { id: "s2", expense_id: "e2", user_id: "u1", companion_id: null, share_amount: 60 },
      { id: "s9", expense_id: "e4", user_id: "u1", companion_id: "c9", share_amount: 40 },
    ],
  };
}

describe("GET /api/travel/trips (PERF-06)", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("loads everything in one database round", async () => {
    const timed = withLatency(createFakeSupabase(seed()).client);
    h.client = timed.client;
    const res = await GET(new NextRequest("http://localhost/api/travel/trips?year=2026"));
    expect(res.status).toBe(200);
    expect(timed.depth()).toBe(1);
  });

  it("gives the same trips, budgets and spend as loading them one after another", async () => {
    // Before: trips, then their budgets and expenses, then the splits of those expenses.
    const before = createFakeSupabase(seed()).client;
    const trips = await listTripsForYear(before, "u1", 2026);
    const expenses = await listTravelExpensesForTrips(before, "u1", trips);
    const { data: budgetRows } = await before
      .from("travel_trip_budgets")
      .select("*")
      .eq("user_id", "u1")
      .in("trip_id", trips.map((t) => t.id));
    const budgets = (budgetRows ?? []).map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      tripId: String(r.trip_id),
      subCategory: String(r.sub_category ?? ""),
      budgetAmount: Number(r.budget_amount ?? 0),
      sortOrder: Number(r.sort_order ?? 0),
    }));
    const splits = await loadSplitsForExpenses(before, "u1", expenses.map((e) => e.id));
    const expected = buildTravelTripSummaries(trips, budgets, expenses, splits);

    h.client = createFakeSupabase(seed()).client;
    const res = await GET(new NextRequest("http://localhost/api/travel/trips?year=2026"));
    const body = (await res.json()) as { items: unknown[]; totals: { budgeted: number; spent: number } };

    expect(body.items).toEqual(JSON.parse(JSON.stringify(expected)));
    // The older trip's budget stays out.
    expect(body.totals.budgeted).toBe(1700);
    // 600 + your 60 of the 120 dinner + 900; Bali and the Food-category row stay out.
    expect(body.totals.spent).toBe(1560);
  });
});
