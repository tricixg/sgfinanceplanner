import { afterEach, describe, expect, it, vi } from "vitest";
import { loadBudgetData } from "@/lib/budget/load";
import { seedDefaultBudget } from "@/lib/budget/seed";
import { defaultBudgetTemplate } from "@/lib/finance/budget";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

afterEach(() => vi.restoreAllMocks());

const U = "u1";
const YM = "2026-12";

type Fake = ReturnType<typeof createFakeSupabase>;
const seed = async (f: Fake) => seedDefaultBudget(f.client, U, YM, await loadBudgetData(f.client, U));

describe("seedDefaultBudget", () => {
  it("gives a new user the default categories at $0", async () => {
    const f = createFakeSupabase({});
    expect(await seed(f)).toBe(true);
    const { months } = await loadBudgetData(f.client, U);
    expect(months[YM].map(({ cat, amt, type, systemKey }) => ({ cat, amt, type, systemKey }))).toEqual(defaultBudgetTemplate());
    expect(months[YM].map((l) => l.cat)).toEqual(expect.arrayContaining(["Travel", "Tax & Misc Fees"]));
  });

  it("adds nothing once a budget month exists, even an empty one", async () => {
    const f = createFakeSupabase({ budget_months: [{ user_id: U, month: YM }] });
    expect(await seed(f)).toBe(false);
    expect(f.table("budget_lines")).toHaveLength(0);
  });

  it("keeps a line that already exists instead of duplicating it", async () => {
    const f = createFakeSupabase({
      budget_lines: [{ id: "t", user_id: U, category: "Travel", line_type: "spend", sort_order: 0 }],
    });
    await seed(f);
    const { months } = await loadBudgetData(f.client, U);
    expect(months[YM].filter((l) => l.cat === "Travel").map((l) => l.id)).toEqual(["t"]);
    expect(months[YM]).toHaveLength(defaultBudgetTemplate().length);
  });

  it("adds no lines when another request claimed the month first", async () => {
    const f = createFakeSupabase({});
    const stale = await loadBudgetData(f.client, U);
    await seed(f);
    await seedDefaultBudget(f.client, U, YM, stale);
    expect(f.table("budget_lines")).toHaveLength(defaultBudgetTemplate().length);
  });

  it("leaves nothing behind when a step fails, so the next load retries", async () => {
    const f = createFakeSupabase({}, {
      failOn: (op) => (op.table === "budget_line_months" && op.kind === "insert" ? "nope" : null),
    });
    await expect(seed(f)).rejects.toThrow("nope");
    expect(f.table("budget_lines")).toHaveLength(0);
    expect(f.table("budget_months")).toHaveLength(0);
  });
});
