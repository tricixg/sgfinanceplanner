import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";

const h = vi.hoisted(() => ({
  client: null as unknown,
  deposits: [] as unknown[],
  categories: [] as { id: string; name: string; slug: string }[],
  accounts: [] as { id: string; name: string }[],
}));

vi.mock("@/lib/supabase/env", () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock("@/lib/auth/require-user", () => ({
  requireSessionUser: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/supabase/authed", () => ({
  createAuthedSupabaseClient: async () => h.client,
}));
vi.mock("@/lib/income/load", () => ({ loadIncomeCategories: async () => h.categories }));
vi.mock("@/lib/credit-cards/load", () => ({
  loadCreditCards: async () => [{ id: "card-1", name: "Cashback Card" }],
}));
vi.mock("@/lib/savings/load-accounts", () => ({
  loadAccountsBundle: async () => ({ accounts: [] }),
}));
vi.mock("@/lib/income/analytics", () => ({
  buildIncomeAnalytics: (input: { deposits: unknown[]; accounts: { id: string; name: string }[] }) => {
    h.deposits = input.deposits;
    h.accounts = input.accounts;
    return { months: [] };
  },
}));

import { GET } from "./route";

describe("GET /api/income/analytics (DATA-004)", () => {
  beforeEach(() => {
    h.deposits = [];
    h.categories = [];
    h.accounts = [];
  });

  it("passes every deposit in the window to the builder, past 1,000", async () => {
    h.client = createFakeReadSupabase({
      savings_transactions: Array.from({ length: 1600 }, (_, i) => ({
        id: `d${String(i).padStart(5, "0")}`,
        user_id: "u1",
        kind: "deposit",
        income_category_id: "cat-1",
        account_id: "acc-1",
        source_record_id: null,
        amount: 5,
        occurred_at: `2026-0${1 + (i % 6)}-10T04:00:00.000Z`,
      })),
    }).client;

    const res = await GET(
      new NextRequest("http://localhost/api/income/analytics?throughYm=2026-06&months=6")
    );
    expect(res.status).toBe(200);
    expect(h.deposits).toHaveLength(1600);
  });

  it("adds card cashback in the window as Cashback income on that card", async () => {
    h.categories = [{ id: "cat-cb", name: "Cashback", slug: "cashback" }];
    h.client = createFakeReadSupabase({
      savings_transactions: [],
      card_cashback: [
        { id: "k1", user_id: "u1", credit_card_id: "card-1", card_statement_id: "s1", amount: 12.5, credited_at: "2026-05-21" },
        { id: "k2", user_id: "u1", credit_card_id: "card-1", card_statement_id: "s0", amount: 9, credited_at: "2025-11-21" },
      ],
    }).client;

    const res = await GET(
      new NextRequest("http://localhost/api/income/analytics?throughYm=2026-06&months=6")
    );
    expect(res.status).toBe(200);
    expect(h.deposits).toEqual([
      {
        amount: 12.5,
        occurredAt: "2026-05-21",
        incomeCategoryId: "cat-cb",
        accountId: "card-1",
        sourceRecordId: null,
      },
    ]);
    expect(h.accounts).toContainEqual({ id: "card-1", name: "Cashback Card" });
  });
});
