import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CardStatementComputed } from "@/lib/cards/types";
import type { CreditCard } from "@/lib/types";
import {
  CardStatementList,
  cashbackDraftChanged,
} from "@/components/credit-cards/CardStatementList";

const stmt = (over: Partial<CardStatementComputed>): CardStatementComputed => ({
  id: "s1",
  creditCardId: "c1",
  creditCardKey: "c1",
  cardName: "Cashback Card",
  statementCloseDate: "2026-12-12",
  cycleStartDate: "2026-11-13",
  cycleEndDate: "2026-12-12",
  paymentDueDate: "2027-01-05",
  carriedForwardIn: 0,
  actualAmount: 500,
  amountIncludesPriorBalance: true,
  minimumDue: 50,
  trackedAmount: 520,
  amountPaid: 0,
  interestAccrued: 0,
  paidAt: null,
  paymentFinancialAccountId: null,
  paymentSavingsTransactionId: null,
  cashbackAmount: null,
  untrackedAmount: 0,
  outstandingBalance: 500,
  balanceTransferPortion: 0,
  isOverdue: false,
  isClosed: true,
  ...over,
});

const card: CreditCard = {
  id: "c1",
  name: "Cashback Card",
  statementDay: 12,
  paymentDueDay: 5,
  statementAmount: 0,
  rewardType: "cashback",
};

const noop = () => {};
function render(s: CardStatementComputed, cards: CreditCard[] = [card]) {
  return renderToStaticMarkup(
    <CardStatementList
      cards={cards}
      statementByCardKey={new Map([["c1", s]])}
      draftActual={{}}
      onDraftActualChange={noop}
      draftMinDue={{}}
      onDraftMinDueChange={noop}
      draftIncludesPrior={{}}
      onDraftIncludesPriorChange={noop}
      draftCashback={{}}
      onDraftCashbackChange={noop}
      savingRow={null}
      undoingRow={null}
      savingConfig={false}
      onSaveRow={noop}
      onUndoPayment={noop}
      onPay={noop}
      confirmUndoStatementId={null}
      onRequestUndoPayment={noop}
      onCancelUndoPayment={noop}
    />
  );
}

describe("CardStatementList cashback column", () => {
  it("nudges for cashback on a cashback card with nothing entered", () => {
    expect(render(stmt({}))).toContain("Enter cashback");
  });

  it("doesn't nudge on a miles card", () => {
    expect(render(stmt({}), [{ ...card, rewardType: "miles" }])).not.toContain("Enter cashback");
  });

  it("shows $0 as none this month, and a saved amount in the field", () => {
    expect(render(stmt({ cashbackAmount: 0 }))).toContain("none this month");
    const html = render(stmt({ cashbackAmount: 20 }));
    expect(html).toContain('value="20"');
    expect(html).not.toContain("Enter cashback");
  });
});

describe("cashbackDraftChanged", () => {
  it("compares the draft with the saved amount", () => {
    expect(cashbackDraftChanged(stmt({ cashbackAmount: 20 }), {})).toBe(false);
    expect(cashbackDraftChanged(stmt({ cashbackAmount: 20 }), { s1: "20.00" })).toBe(false);
    expect(cashbackDraftChanged(stmt({ cashbackAmount: 20 }), { s1: "25" })).toBe(true);
    expect(cashbackDraftChanged(stmt({ cashbackAmount: 20 }), { s1: "" })).toBe(true);
    expect(cashbackDraftChanged(stmt({ cashbackAmount: null }), { s1: "0" })).toBe(true);
  });
});
