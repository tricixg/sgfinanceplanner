import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  today: "2026-11-30",
  adminNull: false,
  ran: [] as string[],
  failUser: null as string | null,
  pings: [] as string[],
}));

vi.mock("@/lib/jobs/heartbeat", () => ({
  pingHeartbeat: async (outcome: "ok" | "fail") => {
    h.pings.push(outcome);
    return "sent";
  },
}));

vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => (h.adminNull ? null : ({} as object)),
}));
vi.mock("@/lib/time/sgt", () => ({ sgtTodayYmd: () => h.today }));
vi.mock("@/lib/jobs/month-end", async (orig) => ({
  ...(await orig<typeof import("@/lib/jobs/month-end")>()),
  listProfileUserIds: async () => ["u1", "u2"],
  processUserMonthEnd: async (_c: unknown, userId: string, ym: string) => {
    h.ran.push(`${userId}:${ym}`);
    if (userId === h.failUser) return { netWorth: false, lines: false, errors: ["load: boom"] };
    return { netWorth: true, lines: true, errors: [] };
  },
}));

import { GET } from "./route";

const call = (url = "http://x/api/cron/month-end", auth: string | null = "Bearer s3cret") =>
  GET(new Request(url, { headers: auth ? { authorization: auth } : {} }));

describe("GET /api/cron/month-end", () => {
  beforeEach(() => {
    h.today = "2026-11-30";
    h.adminNull = false;
    h.ran = [];
    h.failUser = null;
    h.pings = [];
    process.env.CRON_SECRET = "s3cret";
  });

  it("is 503 when CRON_SECRET is not configured (fails closed)", async () => {
    delete process.env.CRON_SECRET;
    const res = await call();
    expect(res.status).toBe(503);
    expect(h.ran).toHaveLength(0);
    // No ping: the heartbeat monitor alerts on the missing check-in.
    expect(h.pings).toEqual([]);
  });

  it.each([null, "Bearer nope"])("is 401 for %s", async (auth) => {
    const res = await call("http://x/api/cron/month-end", auth);
    expect(res.status).toBe(401);
    expect(h.ran).toHaveLength(0);
    expect(h.pings).toEqual([]);
  });

  it("skips on days that are not the last day of the month (SGT)", async () => {
    h.today = "2026-11-29";
    const body = await (await call()).json();
    expect(body).toMatchObject({ skipped: true, month: "2026-11" });
    expect(h.ran).toHaveLength(0);
    // Pinged on skip days too, so the monitor knows the schedule is firing.
    expect(h.pings).toEqual(["ok"]);
  });

  it("runs for every user on the last day of the month", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, month: "2026-11", users: 2, netWorthWritten: 2, linesFrozen: 2, failedUsers: 0 });
    expect(h.ran.sort()).toEqual(["u1:2026-11", "u2:2026-11"]);
    expect(h.pings).toEqual(["ok"]);
  });

  it("answers 500, logs a server_error and pings /fail when any user fails (OPS-01)", async () => {
    h.failUser = "u2";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, month: "2026-11", users: 2, netWorthWritten: 1, failedUsers: 1 });
    expect(h.pings).toEqual(["fail"]);
    const lines = err.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('"event":"server_error"') && l.includes('"scope":"cron/month-end"'))).toBe(true);
    err.mockRestore();
  });

  it("?force=1 runs mid-month for the current month (and says it was forced)", async () => {
    h.today = "2026-11-17";
    const body = await (await call("http://x/api/cron/month-end?force=1")).json();
    expect(body).toMatchObject({ ok: true, forced: true, month: "2026-11" });
    expect(h.ran).toHaveLength(2);
  });

  it("force still needs the secret", async () => {
    h.today = "2026-11-17";
    const res = await call("http://x/api/cron/month-end?force=1", "Bearer nope");
    expect(res.status).toBe(401);
    expect(h.ran).toHaveLength(0);
  });

  it("is 503 when the service-role key is missing", async () => {
    h.adminNull = true;
    expect((await call()).status).toBe(503);
    expect(h.pings).toEqual(["fail"]);
  });
});
