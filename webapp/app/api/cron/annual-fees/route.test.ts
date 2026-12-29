import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ runs: 0, failedUsers: 0 }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/jobs/annual-fees", () => ({
  runAnnualFeeReminders: async () => {
    h.runs += 1;
    return { usersDue: 1, remindersSent: 1, blockedUsers: 0, failedUsers: h.failedUsers };
  },
}));

import { GET } from "./route";

const call = (auth: string | null = "Bearer s3cret") =>
  GET(new Request("http://x/api/cron/annual-fees", { headers: auth ? { authorization: auth } : {} }));

describe("GET /api/cron/annual-fees", () => {
  beforeEach(() => {
    h.runs = 0;
    h.failedUsers = 0;
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", "");
  });

  it.each([null, "Bearer nope"])("is 401 for %s", async (auth) => {
    expect((await call(auth)).status).toBe(401);
    expect(h.runs).toBe(0);
  });

  it.each(["CRON_SECRET", "TELEGRAM_BOT_TOKEN"])("is 503 without %s", async (name) => {
    vi.stubEnv(name, "");
    expect((await call()).status).toBe(503);
    expect(h.runs).toBe(0);
  });

  it("runs with the secret", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, remindersSent: 1 });
  });

  it("answers 500 and logs a server_error when a user fails", async () => {
    h.failedUsers = 1;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call()).status).toBe(500);
    expect(err.mock.calls.some((c) => String(c[0]).includes('"scope":"cron/annual-fees"'))).toBe(true);
    err.mockRestore();
  });
});
