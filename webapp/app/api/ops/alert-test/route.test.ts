import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAlertThrottle } from "@/lib/observability/alerts";
import { POST } from "./route";

const call = (auth: string | null = "Bearer s3cret") =>
  POST(new Request("http://x/api/ops/alert-test", { method: "POST", headers: auth ? { authorization: auth } : {} }));

describe("POST /api/ops/alert-test (OPS-01)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetAlertThrottle();
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "bot-token");
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", "12345");
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is 503 without CRON_SECRET and 401 with a wrong one, sending nothing", async () => {
    expect((await call("Bearer nope")).status).toBe(401);
    expect((await call(null)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs a server_error line and delivers a test alert", async () => {
    const res = await call();
    expect(await res.json()).toEqual({ ok: true, alert: "sent" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const text = JSON.parse(String(init.body)).text as string;
    expect(text).toContain("Where: ops/alert-test");
    const logged = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.includes('"scope":"ops/alert-test"'))).toBe(true);
  });

  it("says when a repeat test is throttled, and when alerts are off", async () => {
    await call();
    expect(await (await call()).json()).toEqual({ ok: true, alert: "throttled" });
    resetAlertThrottle();
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", "");
    expect(await (await call()).json()).toEqual({ ok: true, alert: "not_configured" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
