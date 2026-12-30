// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyState } from "@/lib/finance/defaults";
import type { UnifiedTransaction } from "@/lib/transactions/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = {
  ...createEmptyState(),
  budgetMonths: {
    "2026-05": [{ id: "a", cat: "Household", amt: 100, type: "fixed" as const }],
    "2026-06": [
      { id: "a", cat: "Household", amt: 100, type: "fixed" as const },
      { id: "b", cat: "Food", amt: 200, type: "spend" as const },
      { id: "c", cat: "Investing", amt: 300, type: "invest" as const },
    ],
  },
};
vi.mock("@/hooks/useAppData", () => ({ useAppData: () => ({ state }) }));
vi.mock("@/hooks/useFinancialAccounts", () => ({ useFinancialAccounts: () => ({ accounts: [] }) }));
vi.mock("@/hooks/useIncomeCategories", () => ({
  useIncomeCategories: () => ({
    categories: [{ id: "i", name: "Salary", slug: "salary", countsAsAdditive: false }],
  }),
}));
vi.mock("@/hooks/useBenefits", () => ({ useBenefits: () => ({ benefits: [] }) }));
vi.mock("@/hooks/useOutstandingCardStatements", () => ({
  useOutstandingCardStatements: () => ({ statements: [], loading: false }),
}));

import { TransactionActionModal } from "@/components/savings/TransactionActionModal";

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function open(patch: Partial<UnifiedTransaction>) {
  const tx = {
    id: "t1",
    recordType: "expense",
    transactionType: "expense",
    amount: -10,
    note: "",
    category: "Household",
    spentAt: "2026-06-10",
    spentTime: "12:00:00",
    ...patch,
  } as UnifiedTransaction;
  act(() => root.render(<TransactionActionModal tx={tx} onClose={() => {}} onSaved={() => {}} />));
  return [...host.querySelectorAll("label")]
    .find((l) => l.textContent?.startsWith("Category"))!
    .querySelector("select")!;
}
const labels = (s: HTMLSelectElement) => [...s.options].map((o) => o.textContent);

describe("TransactionActionModal category", () => {
  it("offers the spending categories budgeted for the transaction's month", () => {
    expect(labels(open({}))).toEqual(["Uncategorized", "Household", "Food"]);
  });

  it("uses the budget of an earlier month for an earlier transaction", () => {
    expect(labels(open({ spentAt: "2026-05-10" }))).toEqual(["Uncategorized", "Household"]);
  });

  it("keeps an old category that isn't in the budget selected", () => {
    const select = open({ category: "Old import" });
    expect(select.value).toBe("Old import");
    expect(labels(select)).toContain("Old import (not in budget)");
  });

  it("offers income sources for income", () => {
    const select = open({ recordType: "budget", transactionType: "income", category: "Salary" });
    expect(labels(select)).toEqual(["Uncategorized", "Salary"]);
  });

  it("saves the picked category", async () => {
    const select = open({});
    await act(async () => {
      select.value = "Food";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const save = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    await act(async () => save.click());
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(patch[1]!.body)).category).toBe("Food");
  });
});
