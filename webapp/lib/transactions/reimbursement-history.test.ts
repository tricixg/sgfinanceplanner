import { describe, expect, it } from "vitest";
import { createFakeReadSupabase } from "@/lib/test-utils/fake-supabase-reads";
import { assertReimbursementAllowed, loadReimbursementTotals, remainingReimbursable } from "./reimburse-totals";
import { loadReimbursementHistory } from "./reimbursement-history";

const link = { user_id: "u1", source_record_type: "expense", source_record_id: "e1" };
const tables = () => ({
  savings_transactions: [
    { ...link, id: "s1", kind: "deposit", amount: 30, occurred_at: "2026-12-01T04:00:00+00:00", note: "Reimb · 00e1 · $80.00", account_id: "a1", income_category_id: "c1" },
    { ...link, id: "s2", kind: "deposit", amount: 5, occurred_at: "2026-12-01T04:00:00+00:00", note: "", account_id: "a1", source_record_id: "other" },
    { ...link, id: "s3", kind: "deposit", amount: 40, occurred_at: "2026-12-02T04:00:00+00:00", note: "", account_id: "a1", source_record_type: "savings", source_record_id: "w1" },
  ],
  budget_transactions: [
    { ...link, id: "b1", transaction_type: "income", amount: 20, spent_at: "2026-12-05", spent_time: "09:30:00", note: "Refund from clinic", category: "Reimbursement", ledger: "Visa", financial_account_id: "f2" },
  ],
  financial_accounts: [
    { id: "f1", user_id: "u1", savings_account_id: "a1", name: "DBS" },
    { id: "f2", user_id: "u1", savings_account_id: null, name: "Visa" },
  ],
  income_categories: [{ id: "c1", user_id: "u1", name: "Medical claims" }],
  benefit_claims: [{ user_id: "u1", source_record_id: "s1", benefit_id: "ben" }],
  benefits: [{ id: "ben", user_id: "u1", name: "Dental" }],
  card_statement_credits: [{ user_id: "u1", source_record_id: "b1" }],
});

describe("loadReimbursementHistory", () => {
  it("lists cash and card reimbursements of one transaction, newest first, with names", async () => {
    const { client } = createFakeReadSupabase(tables());
    expect(await loadReimbursementHistory(client, "u1", "expense", "e1")).toEqual([
      { id: "b1", recordType: "budget", amount: 20, occurredAt: "2026-12-05T01:30:00.000Z", accountName: "Visa", category: "Reimbursement", note: "Refund from clinic", benefitName: null, appliedToStatement: true },
      { id: "s1", recordType: "savings", amount: 30, occurredAt: "2026-12-01T04:00:00.000Z", accountName: "DBS", category: "Medical claims", note: "", benefitName: "Dental", appliedToStatement: false },
    ]);
  });

  it("adds up to the total the lists use, and shows nothing to another user", async () => {
    const { client } = createFakeReadSupabase(tables());
    const items = await loadReimbursementHistory(client, "u1", "expense", "e1");
    const totals = await loadReimbursementTotals(client, "u1");
    expect(items.reduce((s, i) => s + i.amount, 0)).toBe(totals.expense.get("e1"));
    expect(await loadReimbursementHistory(client, "u2", "expense", "e1")).toEqual([]);
  });
});

describe("reimbursement cap", () => {
  it("leaves the unreimbursed part, never below zero", () => {
    expect(remainingReimbursable(-80, 30)).toBe(50);
    expect(remainingReimbursable(0.3, 0.1 + 0.1)).toBe(0.1);
    expect(remainingReimbursable(50, 60)).toBe(0);
  });

  it("applies to cash withdrawals as well", async () => {
    const { client } = createFakeReadSupabase(tables());
    await expect(assertReimbursementAllowed(client, "u1", "savings", "w1", 100, 60)).resolves.toBeUndefined();
    await expect(assertReimbursementAllowed(client, "u1", "savings", "w1", 100, 60.01)).rejects.toThrow(
      "Reimbursement exceeds remaining amount"
    );
  });
});
