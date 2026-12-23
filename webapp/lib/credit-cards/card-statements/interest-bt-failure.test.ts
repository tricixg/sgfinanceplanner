/** FIN-06: a failed balance-transfer lookup must not turn into higher interest. */
import { afterEach, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { recomputeInterestForStatement } from "@/lib/credit-cards/card-statements/interest";
import type { DbCreditCard } from "@/lib/credit-cards/mappers";
import type { DbCardStatement } from "@/lib/credit-cards/card-statements/mappers";
import type { CardSpendIndex } from "@/lib/cards/statement-spend-index";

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
  interestAccrued: 5,
  paidAt: null,
} as unknown as DbCardStatement;
const noSpend = { dailySpendInRange: () => ({}) } as unknown as CardSpendIndex;

const fake = (outstanding: number, failLookup = false) =>
  createFakeSupabase(
    {
      card_statements: [{ id: "stmt-1", user_id: USER, interest_accrued: 5 }],
      other_loans: [
        {
          id: "bt-1",
          user_id: USER,
          loan_type: "balance_transfer",
          source_credit_card_id: "card-1",
          outstanding,
          finance_charge: 0,
          paid_at: null,
        },
      ],
    },
    { failOn: (op) => (failLookup && op.table === "other_loans" ? "connection lost" : null) }
  );
const saved = (f: ReturnType<typeof fake>) => f.table("card_statements")[0]!.interest_accrued;

afterEach(() => vi.restoreAllMocks());

it("charges no interest on the 0% balance transfer", async () => {
  const some = fake(400);
  const all = fake(1000);
  const partial = await recomputeInterestForStatement(some.client, USER, card, stmt, noSpend);
  expect(partial).toBeGreaterThan(0);
  expect(await recomputeInterestForStatement(all.client, USER, card, stmt, noSpend)).toBe(0);
  expect(saved(all)).toBe(0);
});

it("reports a failed lookup and leaves the saved interest unchanged", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const f = fake(1000, true);
  await expect(recomputeInterestForStatement(f.client, USER, card, stmt, noSpend)).rejects.toThrow(
    "connection lost"
  );
  expect(saved(f)).toBe(5);
});
