/** Migration 115: trip expenses linked to their trip by id. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, MIGRATIONS_DIR, type TestDb } from "./test-db";

const SQL = readFileSync(path.join(MIGRATIONS_DIR, "115_expense_travel_trip_link.sql"), "utf8");

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

const insert = async (sql: string, params: unknown[]) =>
  (await db.query<{ id: string }>(`${sql} returning id`, params))[0].id;
const addTrip = (u: string, name: string, year: number) =>
  insert("insert into travel_trips (user_id, name, start_date, end_date) values ($1, $2, $3, $4)", [
    u, name, `${year}-03-01`, `${year}-03-08`,
  ]);
const addExpense = (u: string, note: string, date: string, category = "Travel", line: string | null = null) =>
  insert(
    "insert into expenses (user_id, amount, category, note, spent_at, budget_line_id) values ($1, 5, $2, $3, $4, $5)",
    [u, category, note, date, line]
  );
const tripOf = async (id: string) =>
  (await db.query<{ t: string | null }>("select travel_trip_id t from expenses where id = $1", [id]))[0].t;

describe("115 expense travel trip link", () => {
  it("links travel expenses to the trip their note names", async () => {
    const [u, other] = [await createUser(db), await createUser(db)];
    const [y26, y27, spring] = [await addTrip(u, "Japan", 2026), await addTrip(u, "Japan", 2027), await addTrip(u, "Japan - Spring", 2027)];
    await addTrip(u, "", 2026);
    const line = await insert(
      "insert into budget_lines (user_id, category, line_type, system_key) values ($1, 'Holidays', 'spend', 'travel')", [u]
    );
    const split = await addExpense(u, "Japan - Food", "2026-03-02");
    await db.query("insert into travel_expense_splits (expense_id, user_id, trip_id) values ($1, $2, $3)", [split, u, y27]);
    const want: [string, string | null][] = [
      [await addExpense(u, "Japan - Flights", "2025-11-20"), y26],
      [await addExpense(u, "Japan - Food \u00b7 ramen", "2026-03-08"), y26],
      [await addExpense(u, "Japan - Flights", "2026-11-20"), y27],
      [await addExpense(u, "Japan - Food", "2027-05-01"), y27],
      [await addExpense(u, "Japan - Spring - Flights", "2026-01-01"), spring],
      [await addExpense(u, "Japan - Food", "2026-03-02", "Holidays", line), y26],
      [split, y27],
      [await addExpense(u, "Japan - Food", "2026-03-02", "Food"), null],
      [await addExpense(u, "Japan - ", "2026-03-02"), null],
      [await addExpense(u, "paid back Amy: Japan", "2026-03-02"), null],
      [await addExpense(other, "Japan - Food", "2026-03-02"), null],
    ];
    await db.exec(SQL);
    for (const [id, trip] of want) expect(await tripOf(id)).toBe(trip);

    // A re-run leaves saved links alone.
    await db.query("update expenses set travel_trip_id = $1 where id = $2", [y27, want[0][0]]);
    await db.exec(SQL);
    expect(await tripOf(want[0][0])).toBe(y27);
  });

  it("keeps the expenses of a deleted trip, unlinked", async () => {
    const u = await createUser(db);
    const trip = await addTrip(u, "Bali", 2026);
    const id = await addExpense(u, "Bali - Food", "2026-03-02");
    await db.exec(SQL);
    expect(await tripOf(id)).toBe(trip);
    await db.query("delete from travel_trips where id = $1", [trip]);
    expect(await tripOf(id)).toBeNull();
  });
});
