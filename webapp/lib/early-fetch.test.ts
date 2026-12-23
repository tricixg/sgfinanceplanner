// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "@/lib/fetch-json";
import {
  EARLY_FETCH_MAX_AGE_MS,
  clearEarlyFetches,
  fetchJsonEarly,
  startEarlyFetch,
  takeEarlyFetch,
} from "./early-fetch";
import { dispatchDomainEvent } from "@/lib/events/domain-events";

vi.mock("@/lib/fetch-json", () => ({ fetchJson: vi.fn() }));

const ok = (data: unknown) => ({ res: { ok: true } as Response, data });

describe("early fetch (PERF-03, PERF-05)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearEarlyFetches();
    vi.mocked(fetchJson).mockReset();
    vi.mocked(fetchJson).mockImplementation(async (url) => ok({ url: String(url) }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands the early request to the page once, then the page fetches for itself", async () => {
    startEarlyFetch("/api/a");
    startEarlyFetch("/api/a"); // a second start reuses the running request
    expect(fetchJson).toHaveBeenCalledTimes(1);

    await expect(fetchJsonEarly("/api/a")).resolves.toEqual(ok({ url: "/api/a" }));
    expect(fetchJson).toHaveBeenCalledTimes(1);

    await fetchJsonEarly("/api/a");
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it("is not used once it is older than the limit", async () => {
    startEarlyFetch("/api/a");
    vi.advanceTimersByTime(EARLY_FETCH_MAX_AGE_MS + 1);
    expect(takeEarlyFetch("/api/a")).toBeNull();
  });

  it("is dropped when anything is saved, so a page never shows figures from before a save", async () => {
    startEarlyFetch("/api/a");
    dispatchDomainEvent("expense:changed");
    expect(takeEarlyFetch("/api/a")).toBeNull();
  });

  it("passes a failed request on to the page that takes it", async () => {
    vi.mocked(fetchJson).mockRejectedValueOnce(new Error("offline"));
    startEarlyFetch("/api/a");
    await expect(fetchJsonEarly("/api/a")).rejects.toThrow("offline");
  });

  it("only matches the exact URL", () => {
    startEarlyFetch("/api/expenses/summary?ym=2026-12");
    expect(takeEarlyFetch("/api/expenses/summary?ym=2026-11")).toBeNull();
  });
});
