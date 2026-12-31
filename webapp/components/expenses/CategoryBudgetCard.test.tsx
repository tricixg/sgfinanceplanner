// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CategoryBudgetCard } from "./CategoryBudgetCard";
import { mapExpense } from "@/lib/savings/db-mappers";
import type { CategoryBudgetSummary } from "@/lib/expenses/budget-summary";

vi.mock("@/lib/time/sgt", async (orig) => ({
  ...(await orig<typeof import("@/lib/time/sgt")>()),
  sgtNowInputDateTime: () => "2026-12-31T10:00",
}));
vi.mock("@/hooks/useFinancialAccounts", () => ({ useFinancialAccounts: () => ({ accounts: [] }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const expense = (id: string, extra: object = {}) => ({
  ...mapExpense({ id, user_id: "u1", amount: 50, spent_at: "2026-12-20", note: id, created_at: "", ...extra }),
  reimbursedAmount: 0,
});
const category = (extra: Partial<CategoryBudgetSummary> = {}): CategoryBudgetSummary => ({
  budgetLineId: "food", category: "Food", lineType: "spend",
  allocated: 100, spent: 50, remaining: 50, expenses: [expense("lunch")], imports: [], ...extra,
});

let root: Root;
let host: HTMLDivElement;
const onAdd = vi.fn(async () => {});
const onMove = vi.fn(async () => {});
beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (c: CategoryBudgetSummary, ym = "2026-12") =>
  act(async () =>
    root.render(
      <CategoryBudgetCard category={c} ym={ym} onAddExpense={onAdd} onDeleteExpense={async () => {}} onMoveExpense={onMove} />
    )
  );
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const checkbox = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]');
const typeAmount = (v: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>(".category-budget-add input.decimal-input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = () =>
  act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

it("moves an item, and undoes a moved one", async () => {
  await render(category());
  expect(host.textContent).not.toContain("over.");
  await act(async () => button("Move to next month")!.click());
  expect(onMove).toHaveBeenLastCalledWith("lunch", true);

  await render(category({ expenses: [], movedOut: [expense("lunch", { budget_month: "2027-01" })] }));
  expect(host.textContent).toContain("Counted in Jan");
  await act(async () => button("Undo")!.click());
  expect(onMove).toHaveBeenLastCalledWith("lunch", false);

  await render(category({ expenses: [expense("lunch", { budget_month: "2027-01" })] }), "2027-01");
  expect(host.textContent).toContain("From Dec");
  expect(button("Move to next month")).toBeUndefined();
});

it("suggests moving an item only when over budget with something to move", async () => {
  await render(category({ spent: 145, remaining: -45 }));
  expect(host.textContent).toContain("$45.00 over. Move an item to next month?");
  await render(category({ spent: 145, remaining: -45, expenses: [expense("sub", { auto_category: "subscription" })] }));
  expect(host.textContent).not.toContain("Move an item");
  expect(button("Move to next month")).toBeUndefined();
});

it("shows why a move failed", async () => {
  onMove.mockRejectedValueOnce(new Error("No connection"));
  await render(category());
  await act(async () => button("Move to next month")!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("No connection");
});

it("offers the checkbox only when the new entry would exceed this month's budget", async () => {
  await render(category());
  await typeAmount("50");
  expect(checkbox()).toBeNull();
  await typeAmount("51");
  await act(async () => checkbox()!.click());
  await submit();
  expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 51, countNextMonth: true }));

  // A tick left behind by a lower amount isn't sent.
  await typeAmount("60");
  await act(async () => checkbox()!.click());
  await typeAmount("20");
  await submit();
  expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 20, countNextMonth: undefined }));

  // The entry is dated December; November's figures say nothing about it.
  await render(category(), "2026-11");
  await typeAmount("500");
  expect(checkbox()).toBeNull();
});
