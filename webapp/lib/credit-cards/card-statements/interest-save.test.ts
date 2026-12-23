/**
 * DATA-04: when a statement's interest changes, the new figure is saved and a
 * refused save is reported instead of looking recorded.
 */
import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { recomputeInterestForStatement } from "@/lib/credit-cards/card-statements/interest";
import type { DbCreditCard } from "@/lib/credit-cards/mappers";
import type { DbCardStatement } from "@/lib/credit-cards/card-statements/mappers";
import type { CardSpendIndex } from "@/lib/cards/statement-spend-index";

vi.mock("@/lib/other-loans/interest-free", () => ({
  loadBalanceTransferInterestExclusion: vi.fn(async () => ({
    principalExclusion: 0,
    financeChargeByDay: new Map(),
  })),
  subtractBtFinanceChargesFromDailySpend: vi.fn((daily: unknown) => daily),
}));

const USER = "u1";
const card = { id: "card-1", interestRateApr: 26.9, financialAccountId: "fa-1" } as unknown as DbCreditCard;
const stmt = {
  id: "stmt-1",
  userId: USER,
  paymentDueDate: "2026-01-15",
  carriedForwardIn: 0,
  actualAmount: 1000,
  amountIncludesPriorBalance: false,
  amountPaid: 0,
  interestAccrued: 0,
  paidAt: null,
} as unknown as DbCardStatement;
const noSpend = { dailySpendInRange: () => new Map() } as unknown as CardSpendIndex;

const seed = () => ({ card_statements: [{ id: "stmt-1", user_id: USER, interest_accrued: 0 }] });

describe("recomputeInterestForStatement save", () => {
  it("saves the new interest on the user's statement", async () => {
    const f = createFakeSupabase(seed());
    const interest = await recomputeInterestForStatement(f.client, USER, card, stmt, noSpend);
    expect(interest).toBeGreaterThan(0);
    expect(f.table("card_statements")[0]!.interest_accrued).toBe(interest);
  });

  it("throws when the database refuses the save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = createFakeSupabase(seed(), {
      failOn: (op) => (op.table === "card_statements" && op.kind === "update" ? "update refused" : null),
    });
    await expect(recomputeInterestForStatement(f.client, USER, card, stmt, noSpend)).rejects.toThrow(
      "update refused"
    );
  });
});
