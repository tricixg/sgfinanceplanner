import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

const USER = { id: "u1", email: "me@example.com" };
const HH = "11111111-1111-4111-8111-111111111111";
let client: unknown;

vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: USER }),
}));
vi.mock("@/lib/supabase/authed", () => ({ createAuthedSupabaseClient: async () => client }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));

import { GET, PATCH, PUT } from "@/app/api/state/route";

describe("GET /api/state", () => {
  beforeEach(() => {
    client = undefined;
  });

  it("returns prefs for a migrated user with a single read — no household bootstrap", async () => {
    const f = createFakeSupabase({
      dashboard_state: [
        { user_id: "u1", data: { prefs: { theme: "dark" }, _migrated_v2: true }, updated_at: "2026-05-01" },
      ],
    });
    client = f.client;
    const body = await (await GET()).json();
    expect(body.data).toEqual({ prefs: { theme: "dark" }, _migrated_v2: true });
    expect(body.source).toBe("database");
    expect(f.ops).toHaveLength(1);
    expect(f.ops[0].table).toBe("dashboard_state");
    expect(f.rpcCalls).toHaveLength(0);
  });

  it("makes no writes and creates no household for a first-time user with no saved state", async () => {
    const f = createFakeSupabase({}, { rpc: { create_solo_household: () => ({ data: HH }) } });
    client = f.client;
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.source).toBe("defaults");
    expect(body.data.prefs).toEqual({});
    // One read of dashboard_state; nothing written, no household bootstrap.
    expect(f.ops.map((o) => `${o.kind}:${o.table}`)).toEqual(["select:dashboard_state"]);
    expect(f.rpcCalls).toHaveLength(0);
  });

  it("concurrent first loads all succeed and still write nothing", async () => {
    const f = createFakeSupabase({}, { rpc: { create_solo_household: () => ({ data: HH }) } });
    client = f.client;
    const responses = await Promise.all(Array.from({ length: 6 }, () => GET()));
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(f.ops.filter((o) => o.kind !== "select")).toHaveLength(0);
    expect(f.rpcCalls).toHaveLength(0);
  });

  it("never migrates or rewrites an old full-snapshot row: it just returns its prefs", async () => {
    const legacy = {
      monthlySal: 5000, loans: [], goals: [], holdings: [], budget: [], accounts: [], ilpPolicies: [],
      prefs: { theme: "dark" },
    };
    const f = createFakeSupabase(
      { dashboard_state: [{ user_id: "u1", data: legacy, updated_at: "2026-01-01" }] },
      { rpc: { create_solo_household: () => ({ data: HH }) } }
    );
    client = f.client;
    const body = await (await GET()).json();
    expect(body.data.prefs).toEqual({ theme: "dark" });
    expect(f.ops.map((o) => `${o.kind}:${o.table}`)).toEqual(["select:dashboard_state"]);
    expect(f.rpcCalls).toHaveLength(0);
  });

  it("saving prefs (PUT) writes only dashboard_state — no household bootstrap either", async () => {
    const f = createFakeSupabase({}, { rpc: { create_solo_household: () => ({ data: HH }) } });
    client = f.client;
    const res = await PUT(
      new Request("http://localhost/api/state", {
        method: "PUT",
        body: JSON.stringify({ data: { prefs: { theme: "dark" } } }),
      }) as never
    );
    expect(res.status).toBe(200);
    expect(f.rpcCalls).toHaveLength(0);
    expect(f.ops.filter((o) => o.kind !== "select").map((o) => o.table)).toEqual(["dashboard_state"]);
  });

  const patch = (body: unknown) =>
    PATCH(
      new Request("http://localhost/api/state", { method: "PATCH", body: JSON.stringify(body) }) as never
    );

  it("PATCH changes only the keys sent, keeping the rest as stored", async () => {
    const f = createFakeSupabase({
      dashboard_state: [{ user_id: "u1", data: { prefs: { firePlanner: { a: 1 }, cashPlan: { ym: "old" } } } }],
    });
    client = f.client;
    const res = await patch({ prefs: { cashPlan: { ym: "2026-12" } } });
    expect(res.status).toBe(200);
    const prefs = { firePlanner: { a: 1 }, cashPlan: { ym: "2026-12" } };
    expect((await res.json()).data.prefs).toEqual(prefs);
    expect((await (await GET()).json()).data.prefs).toEqual(prefs);
  });

  it("PATCH writes nothing when the body is bad or the stored prefs can't be read", async () => {
    const f = createFakeSupabase({}, { failOn: (op) => (op.kind === "select" ? "down" : null) });
    client = f.client;
    expect((await patch({ prefs: [] })).status).toBe(400);
    expect((await patch({ prefs: { cashPlan: {} } })).status).toBe(500);
    expect(f.ops.filter((o) => o.kind !== "select")).toHaveLength(0);
  });

  it("a failing read returns the request ID it logged (OPS-002)", async () => {
    const ID = "hnd1::iad1::abcde-1700000000000-0123456789ab";
    const f = createFakeSupabase({}, { failOn: (op) => (op.kind === "select" ? "connection refused" : null) });
    client = f.client;
    const logged: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a));

    // The wrapper reads the request's headers; GET itself takes no arguments.
    const res = await (GET as unknown as (r: Request) => Promise<Response>)(
      new Request("http://localhost/api/state", { headers: { "x-request-id": ID } })
    );
    const body = await res.json();
    spy.mockRestore();

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: "Something went wrong. Please try again.", requestId: ID });
    expect(res.headers.get("x-request-id")).toBe(ID);
    const serverLine = logged.map((a) => String(a[0])).find((l) => l.includes("server_error"))!;
    expect(JSON.parse(serverLine).requestId).toBe(ID);
    // The database's own text never reaches the browser.
    expect(JSON.stringify(body)).not.toContain("connection refused");
  });
});
