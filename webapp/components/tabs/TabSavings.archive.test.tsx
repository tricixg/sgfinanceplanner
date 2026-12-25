// @vitest-environment jsdom
/** Archiving a finished goal: it moves to the archived list and is saved, never deleted. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TabSavings } from "@/components/tabs/TabSavings";
import type { SavingsBundle, SavingsGoal } from "@/lib/savings/types";
import { sgtTodayYmd } from "@/lib/time/sgt";

vi.mock("@/components/savings/GoalsProgressBar", () => ({ GoalsProgressBar: () => null }));

const goal = (o: Partial<SavingsGoal>): SavingsGoal => ({
  id: "g1", scope: "individual", ownerUserId: "me", householdId: null, name: "Trip",
  targetAmount: 100, savedAmount: 100, startDate: null, targetDate: null,
  monthlyContribution: 0, splits: null, whereLabel: "", linkedAccountId: null,
  linkedPoolId: null, linkedFundId: null, sortOrder: 0, archivedOn: null, ...o,
});

let host: HTMLDivElement;
let root: Root;
const saveGoals = vi.fn<(goals: SavingsGoal[]) => Promise<void>>(async () => {});

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  saveGoals.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(goals: SavingsGoal[]) {
  const savings = {
    pools: [], goals, totals: {}, householdId: null, paired: false, myUserId: "me", members: [],
  } as unknown as SavingsBundle;
  act(() =>
    root.render(
      <TabSavings
        savings={savings}
        configured
        personalAccounts={[]}
        savePools={async () => {}}
        saveGoals={saveGoals}
        recordPoolTransaction={async () => {}}
      />
    )
  );
}
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label
  );
const click = (label: string) => act(async () => button(label)!.click());

it("offers Archive only on reached goals and saves the full list with the date", async () => {
  render([goal({}), goal({ id: "g2", name: "Car", savedAmount: 10 })]);
  expect(button("Archive Car")).toBeUndefined();
  await click("Archive Trip");
  const sent = saveGoals.mock.calls[0]![0];
  expect(sent.map((g) => [g.id, g.archivedOn])).toEqual([["g1", sgtTodayYmd()], ["g2", null]]);
});

it("keeps archived goals in a collapsed list and restores them", async () => {
  render([goal({ archivedOn: "2026-12-01" })]);
  expect(host.textContent).not.toContain("Trip");
  await click("▸Show 1 archived goal");
  expect(host.textContent).toContain("Trip");
  await click("Restore Trip");
  expect(saveGoals.mock.calls[0]![0][0]!.archivedOn).toBeNull();
});

it("can archive an unreached goal while editing, saved with the rest of the edit", async () => {
  render([goal({ savedAmount: 10 })]);
  await click("Edit");
  await click("Archive");
  expect(saveGoals).not.toHaveBeenCalled();
  await click("Save");
  expect(saveGoals.mock.calls[0]![0][0]!.archivedOn).toBe(sgtTodayYmd());
});
