// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "@/lib/fetch-json";
import { addMonthsYm } from "@/lib/finance/calendar";
import { useCashflowAnalytics } from "./useCashflowAnalytics";

vi.mock("@/lib/fetch-json", () => ({ fetchJson: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A month's figures that only depend on the month, as the real endpoints' are. */
const spendFor = (ym: string) => Number(ym.replace("-", "")) % 997;
const incomeFor = (ym: string) => Number(ym.replace("-", "")) % 1009;

function fakeEndpoints() {
  vi.mocked(fetchJson).mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    const through = url.searchParams.get("throughYm")!;
    const n = Number(url.searchParams.get("months"));
    const months = Array.from({ length: n }, (_, i) => addMonthsYm(through, -(n - 1 - i)));
    if (url.pathname === "/api/spending/analytics") {
      const monthly = months.map((ym) => ({
        ym,
        total: spendFor(ym),
        byCategory: [{ id: "c1", label: "Food", amount: spendFor(ym) }],
        byCard: [],
      }));
      return { res: { ok: true }, data: { analytics: { monthly, categoryOrder: ["c1"] } } } as never;
    }
    const monthly = months.map((ym) => ({
      ym,
      total: incomeFor(ym),
      byCategory: [{ id: "i1", label: "Salary", amount: incomeFor(ym) }],
      byAccount: [],
    }));
    return { res: { ok: true }, data: { analyticsTrueIncome: { monthly } } } as never;
  });
}

let root: Root;
let host: HTMLDivElement;
const latest: { result: ReturnType<typeof useCashflowAnalytics> | null } = { result: null };

function Probe({ earliest }: { earliest: string }) {
  const result = useCashflowAnalytics(true, "2026-12", earliest);
  useEffect(() => {
    latest.result = result;
  });
  return null;
}

beforeEach(() => {
  vi.mocked(fetchJson).mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  fakeEndpoints();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("useCashflowAnalytics requests (PERF-04)", () => {
  it("loads FIRE's 12 months with one request per endpoint, every month as before", async () => {
    await act(async () => root.render(<Probe earliest="2025-12" />));
    expect(vi.mocked(fetchJson).mock.calls.map(([u]) => String(u)).sort()).toEqual([
      "/api/income/analytics?months=18&throughYm=2026-12",
      "/api/spending/analytics?months=18&throughYm=2026-12&scope=all",
    ]);
    const flows = latest.result!.flows;
    expect(flows.size).toBe(18);
    for (let i = 0; i < 18; i++) {
      const ym = addMonthsYm("2026-12", -i);
      expect(flows.get(ym)).toMatchObject({ ym, spending: spendFor(ym), income: incomeFor(ym) });
    }
    expect(latest.result!.categoryOrder).toEqual(["c1"]);
  });

  it("widening the range only asks for the months not loaded yet", async () => {
    await act(async () => root.render(<Probe earliest="2026-07" />));
    vi.mocked(fetchJson).mockClear();
    await act(async () => root.render(<Probe earliest="2025-01" />));
    expect(vi.mocked(fetchJson).mock.calls.map(([u]) => String(u)).sort()).toEqual([
      "/api/income/analytics?months=18&throughYm=2026-06",
      "/api/spending/analytics?months=18&throughYm=2026-06&scope=all",
    ]);
    expect(latest.result!.flows.size).toBe(24);
  });
});
