// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "@/lib/fetch-json";
import { TabRecurring } from "./TabRecurring";

vi.mock("@/lib/fetch-json", () => ({ fetchJson: vi.fn() }));
vi.mock("@/hooks/useAppData", () => ({ useAppData: () => ({ state: { budget: [] } }) }));
vi.mock("@/hooks/useFunds", () => ({ useFunds: () => ({ funds: [] }) }));
vi.mock("@/lib/finance/budget", async (orig) => ({
  ...(await orig<typeof import("@/lib/finance/budget")>()),
  budgetLinesForMonth: () => [],
}));
vi.mock("@/components/tax/TaxRecurringTable", () => ({ TaxRecurringTable: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const editButtons = () =>
  [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Edit");

describe("TabRecurring edit controls", () => {
  it("stay off after a failed load, and turn on after a retry succeeds", async () => {
    const mock = vi.mocked(fetchJson);
    mock.mockResolvedValue({ res: { ok: false }, data: { error: "Server error" } } as never);
    await act(async () => root.render(<TabRecurring enabled />));
    expect(editButtons()).toHaveLength(3);
    expect(editButtons().every((b) => b.disabled)).toBe(true);

    mock.mockResolvedValue({
      res: { ok: true },
      data: { rows: [], subscriptions: [], investments: [], bnplPlans: [] },
    } as never);
    const retry = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again");
    await act(async () => retry!.click());
    expect(editButtons().every((b) => !b.disabled)).toBe(true);
  });
});
