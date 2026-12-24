import { afterEach, describe, expect, it, vi } from "vitest";
import { failUrl, heartbeatUrl, pingHeartbeat } from "@/lib/jobs/heartbeat";

afterEach(() => vi.restoreAllMocks());

const env = (v?: string) => ({ MONTH_END_HEARTBEAT_URL: v }) as unknown as NodeJS.ProcessEnv;

describe("heartbeatUrl", () => {
  it("accepts only an https URL", () => {
    expect(heartbeatUrl(env())).toBeNull();
    expect(heartbeatUrl(env("  "))).toBeNull();
    expect(heartbeatUrl(env("not a url"))).toBeNull();
    expect(heartbeatUrl(env("http://hc.example/abc"))).toBeNull();
    expect(heartbeatUrl(env("https://hc.example/abc"))?.toString()).toBe("https://hc.example/abc");
  });
});

describe("failUrl", () => {
  it("appends /fail to the path and keeps the query", () => {
    expect(failUrl(new URL("https://hc.example/abc")).toString()).toBe("https://hc.example/abc/fail");
    expect(failUrl(new URL("https://hc.example/abc/?x=1")).toString()).toBe("https://hc.example/abc/fail?x=1");
  });
});

describe("pingHeartbeat", () => {
  const url = new URL("https://hc.example/abc");

  it("pings the URL on success and <url>/fail on failure", async () => {
    const f = vi.fn(async () => new Response("OK"));
    expect(await pingHeartbeat("ok", { url, fetchImpl: f as unknown as typeof fetch })).toBe("sent");
    expect(await pingHeartbeat("fail", { url, fetchImpl: f as unknown as typeof fetch })).toBe("sent");
    expect(f.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual([
      "https://hc.example/abc",
      "https://hc.example/abc/fail",
    ]);
  });

  it("does nothing when unset, and never throws or logs the URL when the ping fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed https://hc.example/abc");
    });
    expect(await pingHeartbeat("ok", { url: null, fetchImpl: f as unknown as typeof fetch })).toBe("not_configured");
    expect(f).not.toHaveBeenCalled();
    expect(await pingHeartbeat("ok", { url, fetchImpl: f as unknown as typeof fetch })).toBe("failed");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("hc.example");
  });
});
