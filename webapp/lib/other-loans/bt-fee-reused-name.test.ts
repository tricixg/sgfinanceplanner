import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { saveOtherLoans } from "./load";
import type { OtherLoan } from "./types";

vi.spyOn(console, "info").mockImplementation(() => {});

const USER = "user-1";
const OLD_BT = "11111111-1111-4111-8111-111111111111";
const OTHER_BT = "22222222-2222-4222-8222-222222222222";
const NAME = "Altitude - BT";
const NOTE = `BT finance charge: ${NAME}`;

const fee = (id: string, amount: number, spentAt: string) => ({
  id,
  user_id: USER,
  amount,
  category: "Tax & Misc Fees",
  note: NOTE,
  spent_at: spentAt,
  financial_account_id: "fa-altitude",
});

const loanRow = (id: string, feeId: string | null) => ({
  id,
  user_id: USER,
  name: NAME,
  loan_type: "balance_transfer",
  source_credit_card_id: "card-uuid",
  finance_charge_expense_id: feeId,
});

const bt = (over: Partial<OtherLoan>): OtherLoan => ({
  name: NAME,
  loanType: "balance_transfer",
  principal: 5000,
  outstanding: 5000,
  interestRateApr: 0,
  feesPaid: 0,
  monthly: 0,
  sourceCreditCardId: "altitude",
  btStartDate: "2026-08-01",
  financeCharge: 125,
  amountPaid: 0,
  ...over,
});

const seed = (loans: Record<string, unknown>[], expenses: Record<string, unknown>[]) => ({
  other_loans: loans,
  expenses,
  credit_cards: [
    { id: "card-uuid", user_id: USER, card_key: "altitude", financial_account_id: "fa-altitude" },
  ],
  financial_accounts: [],
  budget_lines: [
    { id: "line-tax", user_id: USER, category: "Tax & Misc Fees", amount: 57.45, line_type: "fixed" },
  ],
});

describe("BT fee category", () => {
  const filed = { category: "Tax & Misc Fees", budget_line_id: "line-tax", note: NOTE };

  it("files a new BT's fee under Tax & Misc Fees with the usual note", async () => {
    const db = createFakeSupabase(seed([], []));
    await saveOtherLoans(db.client, USER, [bt({})]);
    expect(db.table("expenses")).toHaveLength(1);
    expect(db.table("expenses")[0]).toMatchObject(filed);
  });

  it.each([["linked", "fee-old"], ["unlinked", null]])(
    "moves a %s fee saved under the old category, without adding a second",
    async (_name, link) => {
      const old = { ...fee("fee-old", 125, "2026-08-01"), category: "Balance transfer finance charge" };
      const db = createFakeSupabase(seed([loanRow(OLD_BT, link)], [old]));
      await saveOtherLoans(db.client, USER, [bt({ id: OLD_BT })]);
      expect(db.table("expenses")).toHaveLength(1);
      expect(db.table("expenses")[0]).toMatchObject({ id: "fee-old", ...filed });
    }
  );

  it("still saves the fee when there is no such budget line", async () => {
    const db = createFakeSupabase({ ...seed([], []), budget_lines: [] });
    await saveOtherLoans(db.client, USER, [bt({})]);
    expect(db.table("expenses")[0]).toMatchObject({ category: "Tax & Misc Fees", note: NOTE });
  });
});

describe("BT fee when a balance transfer name is reused", () => {
  it("gives a new BT its own fee and leaves the older one alone", async () => {
    const db = createFakeSupabase(
      seed([loanRow(OLD_BT, "fee-old")], [fee("fee-old", 125, "2026-08-01")])
    );
    await saveOtherLoans(db.client, USER, [
      bt({ id: OLD_BT }),
      bt({ btStartDate: "2027-08-01", financeCharge: 90 }),
    ]);

    const fees = db.table("expenses");
    expect(fees).toHaveLength(2);
    expect(fees.find((e) => e.id === "fee-old")).toMatchObject({
      amount: 125,
      spent_at: "2026-08-01",
    });
    const added = fees.find((e) => e.id !== "fee-old");
    expect(added).toMatchObject({
      amount: 90,
      spent_at: "2027-08-01",
      financial_account_id: "fa-altitude",
    });
    const newLoan = db.table("other_loans").find((l) => l.id !== OLD_BT);
    expect(newLoan?.finance_charge_expense_id).toBe(added?.id);
    expect(db.table("other_loans").find((l) => l.id === OLD_BT)?.finance_charge_expense_id).toBe(
      "fee-old"
    );
  });

  it("gives two new BTs with one name, saved together, a fee each", async () => {
    const db = createFakeSupabase(seed([], []));
    await saveOtherLoans(db.client, USER, [bt({}), bt({ financeCharge: 90 })]);
    expect(db.table("expenses").map((e) => e.amount)).toEqual([125, 90]);
    const links = db.table("other_loans").map((l) => l.finance_charge_expense_id);
    expect(new Set(links).size).toBe(2);
  });

  it("doesn't take another BT's fee when a fee is added to an existing BT", async () => {
    const db = createFakeSupabase(
      seed(
        [loanRow(OLD_BT, "fee-old"), loanRow(OTHER_BT, null)],
        [fee("fee-old", 125, "2026-08-01")]
      )
    );
    await saveOtherLoans(db.client, USER, [
      bt({ id: OLD_BT }),
      bt({ id: OTHER_BT, btStartDate: "2027-08-01", financeCharge: 90 }),
    ]);
    expect(db.table("expenses").map((e) => e.amount)).toEqual([125, 90]);
  });

  it("still relinks an existing BT's own fee when only the link was lost", async () => {
    const db = createFakeSupabase(
      seed([loanRow(OLD_BT, null)], [fee("fee-old", 125, "2026-08-01")])
    );
    await saveOtherLoans(db.client, USER, [bt({ id: OLD_BT })]);
    expect(db.table("expenses")).toHaveLength(1);
    expect(db.table("other_loans")[0].finance_charge_expense_id).toBe("fee-old");
  });

  it("updates a BT's own linked fee in place", async () => {
    const db = createFakeSupabase(
      seed([loanRow(OLD_BT, "fee-old")], [fee("fee-old", 125, "2026-08-01")])
    );
    await saveOtherLoans(db.client, USER, [bt({ id: OLD_BT, financeCharge: 130 })]);
    expect(db.table("expenses")).toHaveLength(1);
    expect(db.table("expenses")[0]).toMatchObject({ id: "fee-old", amount: 130 });
  });

  it("stops instead of adding a second fee when the lookup fails", async () => {
    const db = createFakeSupabase(
      seed([loanRow(OLD_BT, null)], [fee("fee-old", 125, "2026-08-01")]),
      { failOn: (op) => (op.table === "expenses" && op.kind === "select" ? "db down" : null) }
    );
    await expect(saveOtherLoans(db.client, USER, [bt({ id: OLD_BT })])).rejects.toThrow("db down");
    expect(db.table("expenses")).toHaveLength(1);
  });
});
