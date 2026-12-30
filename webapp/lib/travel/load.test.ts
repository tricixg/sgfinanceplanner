import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { withLatency } from "@/lib/test-utils/latency-supabase";
import {
  listTripExpenses,
  unlinkTripIfNoteLeavesIt,
  listTravelExpensesForTrips,
  loadAllTravelSplits,
  loadSplitsForExpenses,
  pickSplits,
  renameTripExpenses,
} from "@/lib/travel/load";
import { buildTravelTripSummaries } from "@/lib/travel/summary";
import type { TravelTrip } from "@/lib/travel/types";

describe("loadSplitsForExpenses", () => {
  it("loads splits and shares together (one round-trip) and skips the DB for no expenses", async () => {
    const f = createFakeSupabase({
      travel_expense_splits: [{ id: "s1", user_id: "u1", expense_id: "e1" }],
      travel_expense_split_shares: [{ id: "h1", user_id: "u1", expense_id: "e1", companion_id: "c1", share_amount: 5 }],
    });
    const timed = withLatency(f.client);
    const map = await loadSplitsForExpenses(timed.client, "u1", ["e1"]);
    expect(map.has("e1")).toBe(true);
    expect(timed.calls).toHaveLength(2);
    expect(timed.depth()).toBe(1);

    const none = withLatency(createFakeSupabase().client);
    expect((await loadSplitsForExpenses(none.client, "u1", [])).size).toBe(0);
    expect(none.calls).toHaveLength(0);
  });
});

describe("listTravelExpensesForTrips", () => {
  const perth: TravelTrip = {
    id: "t1",
    userId: "u1",
    name: "Perth 2027",
    country: "Australia",
    startDate: "2027-03-01",
    endDate: "2027-03-08",
    status: "planned",
    sortOrder: 0,
    flights: [],
    accommodation: "",
  };
  const expense = (id: string, note: string, spentAt: string, amount = 100, category = "Travel") => ({
    id,
    user_id: "u1",
    category,
    amount,
    note,
    spent_at: spentAt,
  });

  it("counts expenses tagged to the trip whatever year they are dated (flights booked a year early)", async () => {
    const f = createFakeSupabase({
      travel_trips: [{ id: "t1", user_id: "u1", name: perth.name, start_date: perth.startDate, end_date: perth.endDate }],
      expenses: [
        expense("e1", "Perth 2027 - Flights", "2026-11-20", 600),
        expense("e2", "Perth 2027 - Accoms · deposit", "2027-01-05", 200),
        expense("e3", "Japan Spring - Flights", "2026-11-20", 900),
        expense("e4", "Perth 2027 - Flights", "2026-11-21", 50, "Food"),
      ],
    });
    const expenses = await listTravelExpensesForTrips(f.client, "u1", [perth]);
    expect(expenses.map((e) => e.id).sort()).toEqual(["e1", "e2"]);

    const [summary] = buildTravelTripSummaries([perth], [], expenses, new Map());
    expect(summary.spent).toBe(800);
  });

  it("skips the DB when there are no trips", async () => {
    const timed = withLatency(createFakeSupabase().client);
    expect(await listTravelExpensesForTrips(timed.client, "u1", [])).toEqual([]);
    expect(timed.calls).toHaveLength(0);
  });
});

describe("loadAllTravelSplits + pickSplits (PERF-06)", () => {
  it("gives the same splits as loading them by expense id, in one round", async () => {
    const seed = {
      travel_expense_splits: [
        { expense_id: "e1", user_id: "u1", trip_id: "t1" },
        { expense_id: "e2", user_id: "u1", trip_id: "t1" },
        { expense_id: "e9", user_id: "u1", trip_id: "t9" },
      ],
      travel_expense_split_shares: [
        { id: "h1", user_id: "u1", expense_id: "e1", companion_id: "c1", share_amount: 5 },
        { id: "h2", user_id: "u1", expense_id: "e1", companion_id: null, share_amount: 5 },
        { id: "h3", user_id: "u1", expense_id: "e2", companion_id: "c2", share_amount: 7 },
        { id: "h9", user_id: "u1", expense_id: "e9", companion_id: "c9", share_amount: 1 },
      ],
    };
    const byId = await loadSplitsForExpenses(createFakeSupabase(seed).client, "u1", ["e1", "e2", "e3"]);
    const timed = withLatency(createFakeSupabase(seed).client);
    const picked = pickSplits(await loadAllTravelSplits(timed.client, "u1"), ["e1", "e2", "e3"]);
    expect(timed.depth()).toBe(1);
    expect([...picked.entries()]).toEqual([...byId.entries()]);
    expect(picked.has("e9")).toBe(false);
  });
});

describe("renameTripExpenses", () => {
  const trip = (id: string, name: string, startDate: string, endDate: string): TravelTrip => ({
    id, userId: "u1", name, country: "Japan", startDate, endDate,
    status: "planned", sortOrder: 0, flights: [], accommodation: "",
  });
  const row = (t: TravelTrip) => ({
    id: t.id, user_id: "u1", name: t.name, country: t.country, start_date: t.startDate, end_date: t.endDate,
  });
  const spend = (id: string, note: string, spent_at: string, category = "Travel") => ({
    id, user_id: "u1", category, amount: 10, note, spent_at,
  });

  async function renamed(trips: TravelTrip[], expenses: ReturnType<typeof spend>[]) {
    const f = createFakeSupabase({ travel_trips: trips.map(row), expenses });
    await renameTripExpenses(f.client, "u1", trips[0], "Tokyo");
    return Object.fromEntries(f.table("expenses").map((e) => [e.id, e.note]));
  }

  it("moves expenses dated before, during and after the trip", async () => {
    const notes = await renamed(
      [trip("t1", "Japan", "2027-03-01", "2027-03-08")],
      [
        spend("early", "Japan - Flights · SQ 638", "2026-11-20"),
        spend("during", "Japan - Food", "2027-03-02"),
        spend("late", "Japan - Misc", "2027-04-01"),
        spend("other", "Bali - Flights", "2027-03-02"),
        spend("food", "Japan - Food", "2027-03-02", "Food"),
      ]
    );
    expect(notes).toEqual({
      early: "Tokyo - Flights · SQ 638",
      during: "Tokyo - Food",
      late: "Tokyo - Misc",
      other: "Bali - Flights",
      food: "Japan - Food",
    });
  });

  it("leaves expenses of another trip with the same name", async () => {
    const notes = await renamed(
      [trip("t2", "Japan", "2027-03-01", "2027-03-08"), trip("t1", "Japan", "2026-03-01", "2026-03-08")],
      [
        spend("a", "Japan - Flights", "2025-12-01"),
        spend("b", "Japan - Food", "2026-03-02"),
        spend("c", "Japan - Flights", "2026-11-20"),
        spend("d", "Japan - Food", "2027-03-02"),
      ]
    );
    expect(notes).toEqual({
      a: "Japan - Flights",
      b: "Japan - Food",
      c: "Tokyo - Flights",
      d: "Tokyo - Food",
    });
  });

  it("can be repeated after stopping part-way", async () => {
    const f = createFakeSupabase({
      travel_trips: [row(trip("t1", "Japan", "2027-03-01", "2027-03-08"))],
      expenses: [spend("a", "Japan - Flights", "2026-11-20"), spend("b", "Japan - Food", "2027-03-02")],
    });
    const japan = trip("t1", "Japan", "2027-03-01", "2027-03-08");
    await renameTripExpenses(f.client, "u1", japan, "Japan - Spring");
    f.table("expenses")[1].note = "Japan - Food";
    await renameTripExpenses(f.client, "u1", japan, "Japan - Spring");
    expect(f.table("expenses").map((e) => [e.note, e.travel_trip_id])).toEqual([
      ["Japan - Spring - Flights", "t1"],
      ["Japan - Spring - Food", "t1"],
    ]);
    await renameTripExpenses(f.client, "u1", { ...japan, name: "Japan - Spring" }, "Japan");
    expect(f.table("expenses").map((e) => e.note)).toEqual(["Japan - Flights", "Japan - Food"]);
  });

  it("leaves expenses of a trip whose longer name starts the same", async () => {
    const notes = await renamed(
      [trip("t1", "Japan", "2027-03-01", "2027-03-08"), trip("t2", "Japan - Spring", "2027-04-01", "2027-04-08")],
      [spend("a", "Japan - Spring - Flights", "2026-11-20"), spend("b", "Japan - Flights", "2026-11-20")]
    );
    expect(notes).toEqual({ a: "Japan - Spring - Flights", b: "Tokyo - Flights" });
  });
});

describe("expenses linked to their trip by id", () => {
  const japan = (id: string, name: string, year: number) => ({
    id, user_id: "u1", name, country: "Japan", start_date: `${year}-03-01`, end_date: `${year}-03-08`,
  });
  const spend = (id: string, note: string, travel_trip_id: string | null, spent_at = "2026-03-02") => ({
    id, user_id: "u1", category: "Travel", amount: 10, note, spent_at, travel_trip_id,
  });
  const setup = () =>
    createFakeSupabase({
      travel_trips: [japan("t1", "Japan", 2026), japan("t2", "Japan", 2027), japan("t3", "Japan - Spring", 2027)],
      expenses: [
        spend("linked", "Japan - Food · late charge", "t2"),
        spend("odd-note", "ramen", "t2"),
        spend("unlinked", "Japan - Food", null),
        spend("longer", "Japan - Spring - Flights", null),
      ],
    });
  type Fake = ReturnType<typeof setup>;
  const idsOf = async (f: Fake, id: string) => {
    const t = f.table("travel_trips").find((r) => r.id === id)!;
    const trip = {
      id, userId: "u1", name: String(t.name), country: "", startDate: String(t.start_date),
      endDate: String(t.end_date), status: "planned", sortOrder: 0, flights: [], accommodation: "",
    } as TravelTrip;
    return (await listTripExpenses(f.client, "u1", trip)).map((e) => `${e.id}:${e.subCategory}`).sort();
  };

  it("puts each expense in one trip: its link first, then the name in its note", async () => {
    const f = setup();
    expect(await idsOf(f, "t1")).toEqual(["unlinked:Food"]);
    expect(await idsOf(f, "t2")).toEqual(["linked:Food", "odd-note:Misc"]);
    expect(await idsOf(f, "t3")).toEqual(["longer:Flights"]);
  });

  it("keeps the link when a note edit still names the trip, or doesn't change it", async () => {
    const f = setup();
    await unlinkTripIfNoteLeavesIt(f.client, "u1", "linked", "Japan - Transport");
    await unlinkTripIfNoteLeavesIt(f.client, "u1", "odd-note", "ramen");
    expect(f.table("expenses").slice(0, 2).map((e) => e.travel_trip_id)).toEqual(["t2", "t2"]);
  });

  it("drops it when the note names another trip or none", async () => {
    const f = setup();
    await unlinkTripIfNoteLeavesIt(f.client, "u1", "linked", "Bali - Food");
    await unlinkTripIfNoteLeavesIt(f.client, "u1", "odd-note", "sushi");
    expect(f.table("expenses").slice(0, 2).map((e) => e.travel_trip_id)).toEqual([null, null]);
  });
});
