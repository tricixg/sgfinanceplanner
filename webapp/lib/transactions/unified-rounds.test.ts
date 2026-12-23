import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { withLatency } from "@/lib/test-utils/latency-supabase";
import { listUnifiedTransactions } from "@/lib/transactions/unified";
import { loadSavingsVisibilityScope } from "@/lib/savings/visibility-scope";

/** A user in a household with a joint pool, and a deposit in each of account and pool. */
function seed(withHousehold = true) {
  return {
    user_savings_accounts: [{ id: "a1", user_id: "u1", name: "DBS" }],
    household_members: withHousehold ? [{ user_id: "u1", household_id: "h1" }] : [],
    savings_pools: [{ id: "p1", household_id: "h1", name: "Joint" }],
    savings_goals: [{ id: "g1", name: "Trip fund" }],
    income_categories: [{ id: "ic1", user_id: "u1", name: "Salary", slug: "salary" }],
    savings_transactions: [
      {
        id: "s1",
        user_id: "u1",
        account_id: "a1",
        kind: "deposit",
        amount: 10,
        occurred_at: "2026-03-01T00:00:00Z",
        income_category_id: "ic1",
        goal_id: "g1",
        expense_id: null,
      },
      {
        id: "s2",
        user_id: "u1",
        pool_id: "p1",
        kind: "deposit",
        amount: 5,
        occurred_at: "2026-03-02T00:00:00Z",
        expense_id: null,
      },
    ],
  };
}

describe("transactions list database rounds (PERF-06)", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("loads the visibility scope in one round, two with a household's pools", async () => {
    const solo = withLatency(createFakeSupabase(seed(false)).client);
    expect(await loadSavingsVisibilityScope(solo.client, "u1")).toEqual({
      accountIds: ["a1"],
      poolIds: [],
    });
    expect(solo.depth()).toBe(1);

    const paired = withLatency(createFakeSupabase(seed()).client);
    expect(await loadSavingsVisibilityScope(paired.client, "u1")).toEqual({
      accountIds: ["a1"],
      poolIds: ["p1"],
    });
    expect(paired.depth()).toBe(2);
  });

  it("names each row's category, goal and source with one round of lookups", async () => {
    const timed = withLatency(createFakeSupabase(seed()).client);
    const page = await listUnifiedTransactions(timed.client, "u1", { source: "savings" });
    // Scope (2), the page (1), then the names (1), each lookup no longer waiting for the last.
    expect(timed.depth()).toBe(4);
    const byId = new Map(page.items.map((i) => [i.id, i]));
    expect(byId.get("s1")).toMatchObject({ category: "Salary", goalName: "Trip fund", accountName: "DBS" });
    expect(byId.get("s2")).toMatchObject({ category: null, goalName: null, accountName: "Joint" });
  });

  it("asks for a filtered total alongside the page instead of after it", async () => {
    const timed = withLatency(createFakeSupabase(seed()).client);
    const page = await listUnifiedTransactions(timed.client, "u1", {
      dateFrom: "2026-03-01",
      dateTo: "2026-03-31",
    });
    expect(page.amountTotal).not.toBeNull();
    expect(timed.depth()).toBe(4);
  });
});
