// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/time/sgt", () => ({ sgtTodayYmd: () => "2026-11-18" }));

import { IncomeMonthCompareChart } from "./IncomeMonthCompareChart";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cat = (id: string, amount: number) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), amount });

/** Two-month analytics ending at `throughYm`; claims are reimbursements. */
function bundle(throughYm: string, withClaims: boolean) {
  const [y, m] = throughYm.split("-").map(Number) as [number, number];
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return {
    categoryOrder: ["salary", "interest", "claims"],
    categorySlugs: { salary: "salary" },
    monthly: [
      { ym: prev, byCategory: [cat("salary", 4000), cat("interest", 50)] },
      {
        ym: throughYm,
        byCategory: [cat("salary", 5000), ...(withClaims ? [cat("claims", 120)] : [])],
      },
    ],
  };
}

let root: Root;
let host: HTMLDivElement;
let urls: string[];

beforeEach(() => {
  urls = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const throughYm = new URL(url, "http://x").searchParams.get("throughYm")!;
      return new Response(
        JSON.stringify({
          configured: true,
          analytics: bundle(throughYm, true),
          analyticsTrueIncome: bundle(throughYm, false),
        }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

const labels = () => [...host.querySelectorAll(".month-compare-label")].map((l) => l.textContent);

describe("IncomeMonthCompareChart", () => {
  it("compares this month's income per category with last month", async () => {
    await act(async () => root.render(<IncomeMonthCompareChart includeReimbursements={false} />));
    await settle();

    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/api/income/analytics?throughYm=2026-11&months=2");
    expect(host.textContent).toContain("Income by category");
    expect(host.textContent).toContain("Bars are Nov 2026");
    expect(labels()).toEqual(["Salary", "Interest"]);
    const salary = host.querySelector(".month-compare-row")!;
    expect(salary.getAttribute("aria-label")).toContain("+25%");
    expect((salary.querySelector(".month-compare-marker") as HTMLElement).style.left).toBe("80%");
  });

  it("adds reimbursements when ticked, without refetching", async () => {
    await act(async () => root.render(<IncomeMonthCompareChart includeReimbursements={false} />));
    await settle();
    await act(async () => root.render(<IncomeMonthCompareChart includeReimbursements />));
    await settle();

    expect(labels()).toEqual(["Salary", "Claims", "Interest"]);
    expect(urls).toHaveLength(1);
  });

  it("steps back a month, showing loading rather than a half-loaded comparison", async () => {
    await act(async () => root.render(<IncomeMonthCompareChart includeReimbursements={false} />));
    await settle();
    const prev = host.querySelector('[aria-label^="Previous month"]') as HTMLButtonElement;
    act(() => prev.click());
    expect(host.textContent).toContain("Loading Oct 2026");
    await settle();

    expect(urls.at(-1)).toContain("throughYm=2026-10");
    expect(host.textContent).toContain("marker is Sep 2026");
  });
});
