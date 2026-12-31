import { describe, expect, it } from "vitest";
import { loadMonthlySaved } from "./monthly-saved";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";

type Row = Record<string, unknown>;

const goal = (id: string, over: Row = {}): Row => ({
  id,
  scope: "individual",
  owner_user_id: "me",
  household_id: null,
  monthly_contribution: 500,
  ...over,
});
const shared = (id: string, over: Row = {}) =>
  goal(id, { scope: "shared", owner_user_id: null, household_id: "hh", ...over });
let n = 0;
const tx = (amount: number, over: Row = {}): Row => ({
  id: `t${n++}`,
  user_id: "me",
  kind: "adjustment",
  amount,
  note: "",
  occurred_at: "2026-05-10T12:00:00+08:00",
  ...over,
});

const load = (tables: Record<string, Row[]>) =>
  loadMonthlySaved(
    createFakeReadSupabase({
      household_members: [{ household_id: "hh", user_id: "me" }],
      user_savings_accounts: [
        { id: "a1", user_id: "me" },
        { id: "a2", user_id: "me" },
        { id: "theirs", user_id: "partner" },
      ],
      savings_pools: [{ id: "p1", household_id: "hh" }],
      investment_funds: [{ id: "f1", user_id: "me" }],
      ...tables,
    }).client,
    "me",
    "2026-05"
  );

describe("loadMonthlySaved", () => {
  it("nets transfers in (recorded as adjustments), deposits and withdrawals", async () => {
    const r = await load({
      savings_goals: [goal("g1", { linked_account_id: "a1" })],
      savings_transactions: [
        tx(800, { account_id: "a1", note: "Transfer from Main" }),
        tx(50.1, { account_id: "a1", kind: "deposit" }),
        tx(-200, { account_id: "a1", kind: "withdrawal" }),
        tx(999, { account_id: "a2" }),
      ],
    });
    expect(r).toEqual({ saved: 650.1, unlinkedGoals: 0 });
  });

  it("counts a shared place once and cancels transfers between linked places", async () => {
    const r = await load({
      savings_goals: [
        goal("g1", { linked_account_id: "a1" }),
        goal("g2", { linked_account_id: "a1" }),
        goal("g3", { linked_account_id: "a2" }),
      ],
      savings_transactions: [
        tx(500, { account_id: "a1" }),
        tx(-300, { account_id: "a1" }),
        tx(300, { account_id: "a2" }),
      ],
    });
    expect(r.saved).toBe(500);
  });

  it("ignores opening balances and fund payouts", async () => {
    const r = await load({
      savings_goals: [
        goal("g1", { linked_account_id: "a1" }),
        goal("g2", { linked_fund_id: "f1" }),
      ],
      savings_transactions: [tx(20000, { account_id: "a1", note: "Opening balance" })],
      fund_transactions: [
        tx(5000, { fund_id: "f1", kind: "deposit", note: "Opening balance" }),
        tx(70, { fund_id: "f1", kind: "payout" }),
        tx(250, { fund_id: "f1", kind: "deposit" }),
      ],
    });
    expect(r.saved).toBe(250);
  });

  it("counts only my own deposits into a shared pool", async () => {
    const r = await load({
      savings_goals: [shared("g1", { linked_pool_id: "p1" })],
      savings_transactions: [
        tx(400, { pool_id: "p1" }),
        tx(600, { pool_id: "p1", user_id: "partner" }),
      ],
    });
    expect(r.saved).toBe(400);
  });

  it("uses Singapore month boundaries", async () => {
    const r = await load({
      savings_goals: [goal("g1", { linked_account_id: "a1" })],
      savings_transactions: [
        tx(1, { account_id: "a1", occurred_at: "2026-04-30T23:59:00+08:00" }),
        tx(10, { account_id: "a1", occurred_at: "2026-05-01T00:00:00+08:00" }),
        tx(100, { account_id: "a1", occurred_at: "2026-05-31T23:59:00+08:00" }),
        tx(1000, { account_id: "a1", occurred_at: "2026-06-01T00:00:00+08:00" }),
      ],
    });
    expect(r.saved).toBe(110);
  });

  it("reports goals it can't track, and null when none are linked", async () => {
    const r = await load({
      savings_goals: [
        goal("g1"),
        goal("g2", { monthly_contribution: 0 }),
        shared("g3", { linked_account_id: "theirs" }),
      ],
      savings_transactions: [tx(500, { account_id: "a1" })],
    });
    expect(r).toEqual({ saved: null, unlinkedGoals: 2 });
  });

  it("skips goals archived or not started in the month", async () => {
    const r = await load({
      savings_goals: [
        goal("g1", { linked_account_id: "a1", archived_on: "2026-05-02" }),
        goal("g2", { linked_account_id: "a2", start_date: "2026-06-01" }),
      ],
      savings_transactions: [tx(500, { account_id: "a1" }), tx(500, { account_id: "a2" })],
    });
    expect(r).toEqual({ saved: null, unlinkedGoals: 0 });
  });

  it("reads past 1,000 rows", async () => {
    const r = await load({
      savings_goals: [goal("g1", { linked_account_id: "a1" })],
      savings_transactions: Array.from({ length: 1200 }, () => tx(1, { account_id: "a1" })),
    });
    expect(r.saved).toBe(1200);
  });
});
