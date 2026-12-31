import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
  filters: [] as [string, unknown][],
}));

vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/supabase/authed", () => ({
  createAuthedSupabaseClient: async () => ({
    from: () => {
      let patch = {};
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          h.updates.push(p);
          patch = p;
          return q;
        },
        eq: (col: string, v: unknown) => {
          h.filters.push([col, v]);
          return q;
        },
        maybeSingle: async () => ({ data: h.row && { ...h.row, ...patch }, error: null }),
      };
      return q;
    },
  }),
}));

import { PATCH } from "./route";

const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/expenses/e1/budget-month", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "e1" }) }
  );

beforeEach(() => {
  h.row = { id: "e1", user_id: "u1", amount: 45, spent_at: "2026-12-20", created_at: "" };
  h.updates = [];
  h.filters = [];
});

it("moves to the next month and back, leaving the date alone", async () => {
  const res = await patch({ nextMonth: true });
  expect((await res.json()).item).toMatchObject({ budgetMonth: "2027-01", spentAt: "2026-12-20" });
  expect(Object.keys(h.updates[0]).sort()).toEqual(["budget_month", "updated_at"]);
  expect(h.filters.filter(([c, v]) => c === "user_id" && v === "u1")).toHaveLength(2);

  await patch({ nextMonth: false });
  expect(h.updates[1].budget_month).toBeNull();
});

it("refuses recurring and tax payments, bad input and missing expenses", async () => {
  h.row = { ...h.row, auto_category: "debt" };
  expect((await patch({ nextMonth: true })).status).toBe(400);
  h.row = { ...h.row, auto_category: null, tax_instalment_id: "t1" };
  expect((await patch({ nextMonth: true })).status).toBe(400);
  expect((await patch({ nextMonth: "yes" })).status).toBe(400);
  h.row = null;
  expect((await patch({ nextMonth: true })).status).toBe(404);
  expect(h.updates).toEqual([]);
});
