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
const fetchMock = vi.fn<typeof fetch>(async () => Response.json({}));

beforeEach(() => {
  fetchMock.mockClear();
  onClose.mockClear();
  onSaved.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const onClose = vi.fn();
const onSaved = vi.fn();
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name);
const click = (name: string) => act(async () => button(name)!.click());
const detail = (label: string) =>
  [...host.querySelectorAll("dt")].find((d) => d.textContent === label)?.nextElementSibling
    ?.textContent;
const field = (label: string) =>
  [...host.querySelectorAll("label")]
    .find((l) => l.textContent?.startsWith(label))
    ?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
function type(label: string, value: string) {
  const el = field(label)!;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  return act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(proto === HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
const patchCall = () => fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
const patchBody = () => JSON.parse(String(patchCall()![1]!.body));

function view(patch: Partial<UnifiedTransaction>) {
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
  act(() => root.render(<TransactionActionModal tx={tx} onClose={onClose} onSaved={onSaved} />));
}

/** Opens the popup, presses Edit and returns the category dropdown. */
function open(patch: Partial<UnifiedTransaction>) {
  view(patch);
  act(() => button("Edit")!.click());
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
    open({});
    await type("Category", "Food");
    await click("Save");
    expect(patchBody().category).toBe("Food");
  });
});

describe("TransactionActionModal details and editing", () => {
  it("opens as text, with the reimbursement section still a form", () => {
    view({ note: "Lunch", typeLabel: "expense", accountName: "UOB One" });
    expect(detail("Note")).toBe("Lunch");
    expect(detail("Date")).toMatch(/10 Jun\w* 2026/);
    expect(detail("Account")).toBe("UOB One");
    expect(field("Note")).toBeUndefined();
    expect(field("Reimburse amount")).toBeTruthy();
    expect(button("Save")).toBeUndefined();
  });

  it("goes back to the updated details after saving, without closing", async () => {
    view({ note: "Lunch" });
    await click("Edit");
    expect(button("Edit")).toBeUndefined();
    expect(button("Reimburse")!.disabled).toBe(true);
    await type("Note", "Dinner");
    await click("Save");
    expect(patchBody().note).toBe("Dinner");
    expect(detail("Note")).toBe("Dinner");
    expect(onSaved).toHaveBeenCalledWith("Transaction updated");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Cancel drops the edits first, and closes from the details", async () => {
    view({ note: "Lunch" });
    await click("Edit");
    await type("Note", "Dinner");
    await click("Cancel");
    expect(detail("Note")).toBe("Lunch");
    expect(onClose).not.toHaveBeenCalled();
    await click("Edit");
    expect(field("Note")!.value).toBe("Lunch");
    await click("Cancel");
    await click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    expect(patchCall()).toBeUndefined();
  });

  it("sends nothing when Save is pressed without a change", async () => {
    view({});
    await click("Edit");
    await click("Save");
    expect(patchCall()).toBeUndefined();
    expect(button("Edit")).toBeTruthy();
  });

  it("keeps the form and shows the error when the save fails", async () => {
    view({ note: "Lunch" });
    await click("Edit");
    await type("Note", "Dinner");
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Nope" }, { status: 400 }));
    await click("Save");
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("Nope");
    expect(field("Note")!.value).toBe("Dinner");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("updates the amount shown and the reimburse amount", async () => {
    view({ recordType: "budget" });
    await click("Edit");
    await type("Amount", "25");
    await click("Save");
    expect(host.querySelector(".tx-details-amount")!.textContent).toContain("25.00");
    expect(field("Reimburse amount")!.value).toBe("25");
  });

  it("shows and saves a savings record in Singapore time", async () => {
    view({
      recordType: "savings",
      transactionType: null,
      spentAt: null,
      spentTime: null,
      occurredAt: "2026-06-10T23:30:00+00:00",
    });
    expect(detail("Date")).toMatch(/11 Jun\w* 2026/);
    expect(detail("Time")).toBe("07:30");
    await click("Edit");
    await type("Note", "Bonus");
    await click("Save");
    expect(new Date(patchBody().occurredAt).toISOString()).toBe("2026-06-10T23:30:00.000Z");
  });
});
