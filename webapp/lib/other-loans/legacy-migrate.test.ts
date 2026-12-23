import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { loadInstalmentLoans } from "@/lib/other-loans/load";

const USER = "u1";
const LEGACY = "33333333-3333-4333-8333-333333333333";

const seed = () => ({
  loans: [
    { id: LEGACY, user_id: USER, name: "Balance transfer", monthly: 0, outstanding: 1200, end_ym: "2027-03" },
  ],
  other_loans: [],
  credit_cards: [],
});

describe("loadInstalmentLoans legacy move (DATA-04)", () => {
  it("moves a zero-monthly loan into other_loans", async () => {
    const f = createFakeSupabase(seed());
    await loadInstalmentLoans(f.client, USER);
    expect(f.table("other_loans")).toHaveLength(1);
    expect(f.table("loans")).toHaveLength(0);
  });

  it("keeps the loan when the database refuses the new row", async () => {
    const f = createFakeSupabase(seed(), {
      failOn: (op) => (op.table === "other_loans" && op.kind === "insert" ? "insert refused" : null),
    });
    await expect(loadInstalmentLoans(f.client, USER)).rejects.toThrow("insert refused");
    expect(f.table("loans").map((r) => r.id)).toEqual([LEGACY]);
  });
});
