// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/time/sgt", () => ({ sgtTodayYmd: () => "2026-11-18" }));

import { DailyCashflowCalendar } from "./DailyCashflowCalendar";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bundle = (ym: string, daily: Record<string, number>) => ({
  monthly: [{ ym, total: Object.values(daily).reduce((s, n) => s + n, 0) }],
  daily,
});

let root: Root;
let host: HTMLDivElement;
let urls: string[];
let fail: boolean;

beforeEach(() => {
  urls = [];
  fail = false;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://x");
      urls.push(url.pathname + url.search);
      const ym = url.searchParams.get("throughYm")!;
      const body = fail
        ? { error: "Nope" }
        : url.pathname.startsWith("/api/spending")
          ? { analytics: bundle(ym, { [`${ym}-03`]: 64.82, [`${ym}-05`]: 0.4 }) }
          : {
              analytics: bundle(ym, { [`${ym}-03`]: 150 }),
              analyticsTrueIncome: bundle(ym, { [`${ym}-03`]: 100 }),
            };
      return new Response(JSON.stringify(body), {
        status: fail ? 500 : 200,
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
const render = async (includeReimbursements = false) => {
  await act(async () =>
    root.render(<DailyCashflowCalendar scope="all" includeReimbursements={includeReimbursements} />)
  );
  await settle();
};

describe("DailyCashflowCalendar", () => {
  it("puts each day's income and expenses on its date, with month totals", async () => {
    await render();
    const grid = [...host.querySelector(".daily-cal-grid")!.children];
    // 1 Nov 2026 is a Sunday: 7 weekday headings, 6 blanks, then the 1st.
    expect(grid).toHaveLength(7 + 6 + 30);
    expect(grid[13]!.textContent).toBe("1");
    const third = grid[15]!;
    expect([...third.children].map((c) => c.textContent)).toEqual(["3", "$100", "$65"]);
    expect(third.getAttribute("href")).toContain("dateFrom=2026-11-03&dateTo=2026-11-03");
    expect(grid[17]!.textContent).toBe("5<$1");
    expect(host.querySelector(".is-today")!.textContent).toBe("18");
    expect([...host.querySelectorAll("dd")].map((d) => d.textContent)).toEqual([
      "$100.00",
      "$65.22",
      "$34.78",
    ]);
  });

  it("follows the reimbursements setting without refetching", async () => {
    await render();
    const before = urls.length;
    await render(true);
    expect(host.querySelector("dd")!.textContent).toBe("$150.00");
    expect(urls).toHaveLength(before);
  });

  it("steps to the previous month", async () => {
    await render();
    await act(async () =>
      (host.querySelector('[aria-label^="Previous month"]') as HTMLButtonElement).click()
    );
    await settle();
    expect(urls.at(-1)).toContain("throughYm=2026-10");
    expect(host.querySelector("a")!.getAttribute("href")).toContain("dateFrom=2026-10-03");
  });

  it("shows a failed load with Retry instead of zero totals", async () => {
    fail = true;
    await render();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("Nope");
    expect(host.querySelector("dd")!.textContent).toBe("—");
    fail = false;
    await act(async () => (host.querySelector('[role="alert"] button') as HTMLButtonElement).click());
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector("dd")!.textContent).toBe("$100.00");
  });
});
