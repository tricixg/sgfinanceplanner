// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyState } from "@/lib/finance/defaults";
import type { TaxAssessment } from "@/lib/tax/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = {
  ...createEmptyState(),
  budget: [{ id: "line-tax", cat: "Tax & Misc Fees", amt: 57.45, type: "fixed" as const }],
};
vi.mock("@/hooks/useAppData", () => ({ useAppData: () => ({ state }) }));
vi.mock("@/hooks/useFinancialAccounts", () => ({
  useFinancialAccounts: () => ({ accounts: [{ id: "acc", name: "DBS Multiplier", accountType: "cash" }] }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

import { TabTax } from "@/components/tabs/TabTax";
import { TaxRecurringTable } from "@/components/tax/TaxRecurringTable";

/** In-memory backend for /api/tax, /api/tax/instalments/:id and /api/expenses. */
function fakeBackend() {
  const ym = new Date().toISOString().slice(0, 7);
  const db = {
    expenses: new Map<string, { id: string; instalmentId: string; amount: number; spentAt: string }>(),
    marked: new Map<string, string>(),
    seq: 0,
  };
  const assessments = (): TaxAssessment[] => [
    {
      id: "ya26",
      yearOfAssessment: 2026,
      incomeLines: [{ label: "Employment", amount: 53805 }],
      deductionLines: [],
      rebate: 0,
      taxPayable: 57.45,
      dueDate: null,
      paymentMethod: "giro",
      deductionDay: 6,
      defaultFinancialAccountId: "acc",
      budgetCategory: "Tax & Misc Fees",
      notes: "",
      instalments: [
        {
          id: "inst1",
          seq: 1,
          dueMonth: ym,
          amount: 57.45,
          markedPaidOn: db.marked.get("inst1") ?? null,
          payment: (() => {
            const e = [...db.expenses.values()].find((x) => x.instalmentId === "inst1");
            return e
              ? { expenseId: e.id, spentAt: e.spentAt, amount: e.amount, financialAccountId: "acc", accountName: "DBS Multiplier" }
              : null;
          })(),
        },
      ],
    },
  ];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === "/api/tax" && method === "GET") return json({ configured: true, assessments: assessments() });
    const mark = /^\/api\/tax\/instalments\/(.+)$/.exec(url);
    if (mark && method === "PATCH") {
      if (body.markedPaidOn) db.marked.set(mark[1], body.markedPaidOn);
      else db.marked.delete(mark[1]);
      return json({ assessments: assessments() });
    }
    if (url === "/api/expenses" && method === "POST") {
      const id = `exp${++db.seq}`;
      db.expenses.set(id, { id, instalmentId: body.taxInstalmentId, amount: body.amount, spentAt: body.spentAt });
      return json({ item: { id } });
    }
    const del = /^\/api\/expenses\/(.+)$/.exec(url);
    if (del && method === "DELETE") {
      db.expenses.delete(del[1]);
      return json({ ok: true });
    }
    return json({ error: `unexpected ${method} ${url}` }, 500);
  });
  return { fetchMock, db, ym };
}

let root: Root;
let host: HTMLDivElement;
let recurringEl: HTMLElement;
let taxEl: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Past useDomainEvent's 150 ms debounce, then let the reload settle. */
const flush = async () => {
  await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
  for (let i = 0; i < 5; i++) {
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  }
};

function click(scope: HTMLElement, label: string) {
  const el = [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`no "${label}" button in: ${scope.textContent}`);
  act(() => el.click());
}

/** The status cell text of the single instalment row in each view. */
const statuses = () => ({
  recurring: recurringEl.querySelector("tbody .tag")?.textContent ?? "",
  tax: [...taxEl.querySelectorAll(".recurring-table tbody .tag")].map((t) => t.textContent).join(" "),
});

async function renderBoth() {
  const backend = fakeBackend();
  vi.stubGlobal("fetch", backend.fetchMock);
  await act(async () => {
    root.render(
      <>
        <div id="recurring">
          <TaxRecurringTable enabled ym={backend.ym} />
        </div>
        <div id="tax">
          <TabTax enabled />
        </div>
      </>
    );
  });
  await flush();
  recurringEl = host.querySelector("#recurring")!;
  taxEl = host.querySelector("#tax")!;
  return backend;
}

describe("tax payments stay in sync between Recurring and the Tax page", () => {
  it("record on Recurring → paid on both; undo on Tax → unpaid on both", async () => {
    await renderBoth();
    expect(statuses().recurring).toBe("Unpaid");
    expect(statuses().tax).toMatch(/Due/);

    click(recurringEl, "Record payment");
    const form = recurringEl.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(statuses().recurring).toMatch(/^Paid/);
    expect(statuses().tax).toBe("Paid");

    click(taxEl, "Undo");
    await flush();
    expect(statuses().recurring).toBe("Unpaid");
    expect(statuses().tax).toMatch(/Due/);
  });

  it("record on Tax → paid on both; undo on Recurring → unpaid on both", async () => {
    await renderBoth();
    click(taxEl, "Record payment");
    const form = taxEl.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(statuses().recurring).toMatch(/^Paid/);
    expect(statuses().tax).toBe("Paid");

    click(recurringEl, "Undo");
    await flush();
    expect(statuses().recurring).toBe("Unpaid");
    expect(statuses().tax).toMatch(/Due/);
  });

  it("mark paid on one side and undo on the other", async () => {
    const { db } = await renderBoth();
    click(recurringEl, "Mark paid");
    await flush();
    expect(db.expenses.size).toBe(0); // no transaction
    expect(statuses().recurring).toMatch(/marked/);
    expect(statuses().tax).toBe("Paid");

    click(taxEl, "Undo");
    await flush();
    expect(statuses().recurring).toBe("Unpaid");
    expect(statuses().tax).toMatch(/Due/);
  });
});
