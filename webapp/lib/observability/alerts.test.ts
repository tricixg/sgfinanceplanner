import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  alertConfig,
  alertForServerError,
  formatAlert,
  resetAlertThrottle,
  sendAlertText,
  takeAlertSlot,
} from "@/lib/observability/alerts";
import { apiError } from "@/lib/api/api-error";

const config = { token: "bot-token", chatId: "12345" };

function okFetch() {
  return vi.fn(async (...args: [string | URL | Request, RequestInit?]) => (void args, new Response("{}", { status: 200 })));
}

beforeEach(() => resetAlertThrottle());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("alertConfig", () => {
  it("is off unless both the bot token and the alert chat id are set", () => {
    expect(alertConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(alertConfig({ TELEGRAM_BOT_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(alertConfig({ ALERT_TELEGRAM_CHAT_ID: "1" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(
      alertConfig({ TELEGRAM_BOT_TOKEN: " t ", ALERT_TELEGRAM_CHAT_ID: " 1 " } as unknown as NodeJS.ProcessEnv)
    ).toEqual({ token: "t", chatId: "1" });
  });
});

describe("formatAlert", () => {
  it("lists only the given fields", () => {
    expect(
      formatAlert({ scope: "api/expenses", message: "boom [n]", code: "23505", method: "POST", path: "/api/expenses", requestId: "r1", env: "production" })
    ).toBe(
      "SG Finance server error (production)\nWhere: api/expenses\nWhat: boom [n]\nCode: 23505\nRequest: POST /api/expenses\nRef: r1"
    );
    expect(formatAlert({ scope: "x", message: "y" })).toBe("SG Finance server error\nWhere: x\nWhat: y");
  });
});

describe("takeAlertSlot", () => {
  it("sends the same error once per 10 minutes", () => {
    expect(takeAlertSlot("a", 0)).toBe(true);
    expect(takeAlertSlot("a", 9 * 60_000)).toBe(false);
    expect(takeAlertSlot("b", 9 * 60_000)).toBe(true);
    expect(takeAlertSlot("a", 10 * 60_000)).toBe(true);
  });

  it("caps alerts at 20 an hour", () => {
    for (let i = 0; i < 20; i++) expect(takeAlertSlot(`k${i}`, i)).toBe(true);
    expect(takeAlertSlot("k20", 100)).toBe(false);
    expect(takeAlertSlot("k20", 60 * 60_000)).toBe(true);
  });
});

describe("sendAlertText", () => {
  it("posts the text to the configured chat through the Telegram Bot API", async () => {
    const f = okFetch();
    expect(await sendAlertText("hi", { config, fetchImpl: f as unknown as typeof fetch })).toBe("sent");
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe("https://api.telegram.org/botbot-token/sendMessage");
    expect(JSON.parse(String(init!.body))).toMatchObject({ chat_id: "12345", text: "hi" });
  });

  it("does nothing when alerts are off", async () => {
    const f = okFetch();
    expect(await sendAlertText("hi", { config: null, fetchImpl: f as unknown as typeof fetch })).toBe("not_configured");
    expect(f).not.toHaveBeenCalled();
  });

  it("never throws, and logs no token or chat id when delivery fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed bot-token 12345");
    });
    expect(await sendAlertText("hi", { config, fetchImpl: down as unknown as typeof fetch })).toBe("failed");
    const rejected = vi.fn(async () => new Response("chat 12345 not found", { status: 400 }));
    expect(await sendAlertText("hi", { config, fetchImpl: rejected as unknown as typeof fetch })).toBe("failed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).not.toMatch(/bot-token|12345/);
  });
});

describe("alertForServerError", () => {
  it("is null when alerts are off", () => {
    expect(alertForServerError({ scope: "x", message: "y" }, { config: null })).toBeNull();
  });

  it("sends a repeated error once, then reports it as throttled", async () => {
    const f = okFetch();
    const opts = { config, fetchImpl: f as unknown as typeof fetch, now: 1000 };
    expect(await alertForServerError({ scope: "x", message: "y" }, opts)).toBe("sent");
    expect(await alertForServerError({ scope: "x", message: "y" }, opts)).toBe("throttled");
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("a deliberate server error raises an alert (OPS-01)", () => {
  it("apiError logs the scrubbed line and sends the same scrubbed fields to Telegram", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "bot-token");
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", "12345");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = okFetch();
    vi.stubGlobal("fetch", f);

    const res = apiError("api/expenses", {
      message: "insert failed for a@b.co: balance 1,234.56 on 3f1c2b8e-9d4a-4c1e-8f2a-1b2c3d4e5f60",
      code: "23505",
    });
    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));

    const text = JSON.parse(String(f.mock.calls[0]![1]!.body)).text as string;
    expect(text).toContain("Where: api/expenses");
    expect(text).toContain("Code: 23505");
    expect(text).not.toMatch(/a@b\.co|1,234\.56|3f1c2b8e/);
  });

  it("sends nothing when alerts are off", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    apiError("api/expenses", new Error("boom"));
    await new Promise((r) => setTimeout(r, 10));
    expect(f).not.toHaveBeenCalled();
  });
});
