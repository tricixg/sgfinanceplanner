import { describe, expect, it } from "vitest";
import { loadMonthlySaved } from "./monthly-saved";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";

type Row = Record<string, unknown>;
let n = 0;
const tx = (amount: number, over: Row = {}): Row => ({
  id: `t${n++}`,
  user_id: "me",
  goal_id: "g1",
  amount,
  occurred_at: "2026-05-10T12:00:00+08:00",
  ...over,
});
const load = (savings: Row[], funds: Row[] = []) =>
  loadMonthlySaved(
    createFakeReadSupabase({ savings_transactions: savings, fund_transactions: funds }).client,
    "me",
    "2026-05"
  );

describe("loadMonthlySaved", () => {
  it("sums goal-tagged money in accounts, pools and funds, less goal withdrawals", async () => {
    expect(
      await load(
        [
          tx(800.1, { account_id: "a1" }),
          tx(400, { pool_id: "p1", goal_id: "g2" }),
          tx(-200, { account_id: "a1" }),
        ],
        [tx(250, { fund_id: "f1" })]
      )
    ).toBe(1250.1);
  });

  it("ignores money moved without a goal", async () => {
    expect(
      await load(
        [tx(5000, { account_id: "a1", goal_id: null }), tx(300, { account_id: "a1" })],
        [tx(900, { fund_id: "f1", goal_id: null })]
      )
    ).toBe(300);
    expect(await load([tx(5000, { goal_id: null })])).toBe(0);
  });

  it("ignores a partner's deposits to a shared goal", async () => {
    expect(await load([tx(400), tx(600, { user_id: "partner" })])).toBe(400);
  });

  it("uses Singapore month boundaries", async () => {
    expect(
      await load([
        tx(1, { occurred_at: "2026-04-30T23:59:00+08:00" }),
        tx(10, { occurred_at: "2026-05-01T00:00:00+08:00" }),
        tx(100, { occurred_at: "2026-05-31T23:59:00+08:00" }),
        tx(1000, { occurred_at: "2026-06-01T00:00:00+08:00" }),
      ])
    ).toBe(110);
  });

  it("reads past 1,000 rows", async () => {
    expect(await load(Array.from({ length: 1200 }, () => tx(1)))).toBe(1200);
  });
});
