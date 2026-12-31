// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ savings: null as unknown }));

vi.mock("@/components/ChartBox", () => ({ ChartBox: () => null }));
vi.mock("@/hooks/useSavings", () => ({
  useSavings: () => ({
    bundle: {
      myUserId: "u1",
      goals: [{ id: "g1", scope: "individual", monthlyContribution: 1000 }],
    },
  }),
}));
vi.mock("@/lib/early-fetch", () => ({
  fetchJsonEarly: async (url: string) => ({
    res: { ok: true },
    data: url.includes("summary")
      ? { categories: [], zeroAllocated: [], computedCategories: [], savings: h.savings }
      : { items: [] },
  }),
}));

import { TabBudgetSavings } from "./TabBudgetSavings";
import { createEmptyState } from "@/lib/finance/defaults";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function render(savings: unknown) {
  h.savings = savings;
  const state = {
    ...createEmptyState(),
    budget: [{ id: "b1", cat: "Food", amt: 200, type: "spend" as const }],
  };
  await act(async () => {
    root.render(<TabBudgetSavings state={state} setState={() => {}} />);
  });
  const rows = [...host.querySelectorAll("tr")].map((tr) =>
    [...tr.children].map((c) => c.textContent ?? "")
  );
  return {
    savings: rows.find((r) => r[0].startsWith("Savings"))!,
    total: rows.find((r) => r[0] === "Total")!,
  };
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("Budget table savings row", () => {
  it("shows what was saved and takes it off the total remaining", async () => {
    const r = await render({ saved: 600, unlinkedGoals: 0 });
    expect(r.savings.slice(2)).toEqual(["$1,000.00", "$600.00", "$400.00"]);
    expect(r.total.slice(2)).toEqual(["$1,200.00", "$600.00", "$600.00"]);
  });

  it("shows a dash and says why when no goal is linked", async () => {
    const r = await render({ saved: null, unlinkedGoals: 1 });
    expect(r.savings.slice(3)).toEqual(["—", "—"]);
    expect(r.savings[0]).toContain("1 goal isn't tracked. Link it on Savings & Goals.");
  });
});
