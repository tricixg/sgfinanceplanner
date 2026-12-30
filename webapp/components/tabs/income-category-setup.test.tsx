// @vitest-environment jsdom
/** Content and On-call: until first use, a button adds the income category the page needs. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabContent } from "@/components/tabs/TabContent";
import { TabOncall } from "@/components/tabs/TabOncall";

type Cat = { id?: string; name: string; slug?: string };
const h = vi.hoisted(() => ({
  categories: [] as unknown[],
  entries: [] as unknown[],
  payments: [] as unknown[],
  put: null as { categories: unknown[]; deletedIds: string[] } | null,
}));

vi.mock("@/hooks/useAccounts", () => ({ useAccounts: () => ({ accounts: [] }) }));
vi.mock("@/lib/fetch-json", () => ({
  fetchJson: async (url: string, init?: { method?: string; body?: string }) => {
    if (url.startsWith("/api/income-categories")) {
      if (init?.method === "PUT") {
        h.put = JSON.parse(init.body!);
        h.categories = (h.put!.categories as Cat[]).map((c, i) => ({ id: `n${i}`, slug: `custom-${i}`, ...c }));
      }
      return { res: { ok: true }, data: { configured: true, categories: h.categories } };
    }
    return {
      res: { ok: true },
      data: { configured: true, entries: h.entries, payments: h.payments, jobs: [], payouts: [], commissions: [] },
    };
  },
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  h.categories = [{ id: "s", name: "Salary", slug: "salary" }];
  h.entries = [];
  h.put = null;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

describe.each([
  { Tab: TabContent, name: "Content Creation", own: "My content", ready: "Shopee commission" },
  { Tab: TabOncall, name: "On-call allowance", own: "Oncall", ready: "Payments received" },
])("$name", ({ Tab, name, own, ready }) => {
  const render = () => act(async () => root.render(<Tab enabled />));

  it("shows only the button, which adds the category and opens the page", async () => {
    await render();
    expect(host.querySelectorAll("button")).toHaveLength(1);
    await act(async () => button(`Add ${name} category`)!.click());
    expect((h.put!.categories as Cat[]).map((c) => c.name)).toEqual(["Salary", name]);
    expect(h.put!.deletedIds).toEqual([]);
    expect(button(`Add ${name} category`)).toBeUndefined();
    expect(host.textContent).toContain(ready);
  });

  it("goes straight to the page when the user has their own category for it", async () => {
    h.categories = [{ id: "x", name: own, slug: "custom-1" }];
    await render();
    expect(button(`Add ${name} category`)).toBeUndefined();
    expect(host.textContent).toContain(ready);
  });
});

it("never hides on-call days already logged", async () => {
  h.entries = [{ id: "e1", startDate: "2026-12-01", endDate: "2026-12-02", dailyRate: 100, note: "" }];
  await act(async () => root.render(<TabOncall enabled />));
  expect(button("Add On-call allowance category")).toBeUndefined();
  expect(host.textContent).toContain("On-call log");
});
