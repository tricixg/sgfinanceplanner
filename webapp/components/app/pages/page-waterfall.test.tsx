// @vitest-environment jsdom
/**
 * Page request timing for Now and Budget (PERF-03, PERF-05), with the network simulated:
 * the app's core data takes CORE_MS to load and each page request takes the time the audit
 * measured for it at 100 ms per database call. "Ready" is when the last response lands,
 * counted from when the page mounts, as in the audit.
 */
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "@/lib/fetch-json";
import { createEmptyState } from "@/lib/finance/defaults";

const CORE_MS = 650;
const REQUEST_MS: [prefix: string, ms: number][] = [
  ["/api/cashflow/additive-income", 326],
  ["/api/expenses/summary", 221],
  ["/api/recurring-subscriptions", 221],
  ["/api/recurring-investments", 221],
];

const h = vi.hoisted(() => {
  let loading = true;
  let state: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState: (next: unknown) => {
      state =
        typeof next === "function"
          ? (next as (p: Record<string, unknown>) => Record<string, unknown>)(state)
          : (next as Record<string, unknown>);
      listeners.forEach((l) => l());
    },
    getLoading: () => loading,
    setLoading: (v: boolean) => {
      loading = v;
      listeners.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
});

vi.mock("@/lib/fetch-json", () => ({ fetchJson: vi.fn() }));
vi.mock("@/hooks/useAppData", () => ({
  useAppData: () => {
    const loading = useSyncExternalStore(h.subscribe, h.getLoading);
    const state = useSyncExternalStore(h.subscribe, h.getState);
    return {
      state,
      setState: h.setState,
      loading,
      snapshotsLoading: false,
      cardsApi: {},
      localMode: false,
    };
  },
}));
vi.mock("@/contexts/AppSessionContext", () => ({ useAppSession: () => ({ id: "u1" }) }));
vi.mock("@/hooks/usePageSavings", () => ({ usePageSavings: () => ({ savingsTotals: null }) }));
vi.mock("@/hooks/useSavings", () => ({
  useSavings: () => ({ bundle: { goals: [], myUserId: "u1" } }),
}));
vi.mock("@/hooks/useDomainLoadError", () => ({ useDomainLoadError: () => ({ error: null }) }));
vi.mock("@/components/app/DomainLoadErrorBanners", () => ({ DomainLoadErrorBanners: () => null }));
vi.mock("@/components/ChartBox", () => ({ ChartBox: () => null }));

import { NowRoute } from "./NowRoute";
import { BudgetRoute } from "./BudgetRoute";
import { clearEarlyFetches } from "@/lib/early-fetch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Call = { url: string; start: number; end: number };

async function timePage(page: React.ReactElement, savedStartYm: string) {
  const t0 = Date.now();
  const calls: Call[] = [];
  vi.mocked(fetchJson).mockImplementation((input) => {
    const url = String(input);
    const ms = REQUEST_MS.find(([p]) => url.startsWith(p))?.[1] ?? 100;
    const call: Call = { url, start: Date.now() - t0, end: -1 };
    calls.push(call);
    return new Promise((resolve) =>
      setTimeout(() => {
        call.end = Date.now() - t0;
        resolve({ res: { ok: true } as Response, data: { items: [] } } as never);
      }, ms)
    );
  });
  clearEarlyFetches();
  h.setState({ ...createEmptyState(), cashflowStartYm: savedStartYm });
  h.setLoading(true);

  const host = document.createElement("div");
  document.body.append(host);
  const root: Root = createRoot(host);
  await act(async () => root.render(page));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(CORE_MS);
    h.setLoading(false);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
  act(() => root.unmount());
  host.remove();
  const ready = Math.max(CORE_MS, ...calls.map((c) => c.end));
  return { ready, calls };
}

describe("page request timing (simulated)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-12-23T04:00:00Z"));
    vi.spyOn(console, "info").mockImplementation(() => {});
    clearEarlyFetches();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Now: the extra-income request runs alongside the core data (PERF-03)", async () => {
    const saved = await timePage(<NowRoute />, "2026-06");
    const current = await timePage(<NowRoute />, "2026-12");
    process.stdout.write("[timing] /now " + JSON.stringify({
      savedStartMonthIsOld: saved,
      savedStartMonthIsCurrent: current,
    }) + "\n");
    for (const r of [saved, current]) {
      // One request, for the month on screen, started before the core data finished.
      expect(r.calls.map((c) => c.url)).toEqual([
        "/api/cashflow/additive-income?startYm=2026-12&count=5",
      ]);
      expect(r.calls[0]!.start).toBeLessThan(CORE_MS);
      expect(r.ready).toBe(CORE_MS);
    }
  });

  it("Budget: spending so far and recurring items run alongside the core data (PERF-05)", async () => {
    const r = await timePage(<BudgetRoute />, "2026-12");
    process.stdout.write("[timing] /budget " + JSON.stringify(r) + "\n");
    expect(r.calls.map((c) => c.url).sort()).toEqual([
      "/api/expenses/summary?ym=2026-12",
      "/api/recurring-investments",
      "/api/recurring-subscriptions",
    ]);
    expect(r.calls.every((c) => c.start < CORE_MS)).toBe(true);
    expect(r.ready).toBe(CORE_MS);
  });
});
