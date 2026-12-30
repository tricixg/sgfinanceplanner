/** Notes name the trip, and unlinked expenses are found by it, so names must be unique. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

let client: unknown;
vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/supabase/authed", () => ({ createAuthedSupabaseClient: async () => client }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));

import { POST } from "@/app/api/travel/trips/route";
import { PUT } from "@/app/api/travel/trips/[id]/route";

const trip = (id: string, name: string, year: number, user_id = "u1") => ({
  id, user_id, name, country: "Japan", start_date: `${year}-03-01`, end_date: `${year}-03-08`,
});
let f: ReturnType<typeof createFakeSupabase>;
const send = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/travel/trips", { method, body: JSON.stringify(body) });
const create = (name: string) =>
  POST(send("POST", { name, country: "Japan", startDate: "2028-03-01", endDate: "2028-03-08" }));
const edit = (id: string, body: unknown) => PUT(send("PUT", body), { params: Promise.resolve({ id }) });
const names = () => f.table("travel_trips").map((t) => t.name);

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  f = createFakeSupabase({
    travel_trips: [trip("t1", "Japan", 2026), trip("t2", "Bali", 2027), trip("x", "Perth", 2027, "u2")],
    expenses: [
      { id: "e1", user_id: "u1", category: "Travel", amount: 10, note: "Bali - Flights", spent_at: "2026-11-20" },
    ],
  });
  client = f.client;
});

describe("unique trip names", () => {
  it("refuses creating a trip with a name in use, ignoring case and spaces", async () => {
    const res = await create(" japan ");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('already have a trip called "Japan"');
    expect(names()).toEqual(["Japan", "Bali", "Perth"]);
  });

  it("allows a new name, including one only another user has", async () => {
    expect((await create("Perth")).status).toBe(200);
  });

  it("refuses renaming to a name in use and changes nothing", async () => {
    const res = await edit("t2", { name: "Japan" });
    expect(res.status).toBe(409);
    expect(names()).toEqual(["Japan", "Bali", "Perth"]);
    expect(f.table("expenses")[0].note).toBe("Bali - Flights");
  });

  it("renames to a free name, or changes only the case, with expenses following", async () => {
    expect((await edit("t2", { name: "Bali 2027" })).status).toBe(200);
    expect(f.table("expenses")[0].note).toBe("Bali 2027 - Flights");
    expect((await edit("t2", { name: "BALI 2027" })).status).toBe(200);
    expect(f.table("expenses")[0].note).toBe("BALI 2027 - Flights");
  });

  it("still lets older trips that share a name be edited", async () => {
    f.table("travel_trips")[1].name = "Japan";
    expect((await edit("t2", { name: "Japan", country: "JP" })).status).toBe(200);
  });
});
