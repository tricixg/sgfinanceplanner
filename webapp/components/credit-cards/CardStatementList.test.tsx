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
  amountBeforeCashback: false,
  statementAmount: null,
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

  it("has no cashback field on a miles card", () => {
    const html = render(stmt({}), [{ ...card, rewardType: "miles" }]);
    expect(html).not.toContain("Enter cashback");
    expect(html).not.toContain(`aria-label="Cashback credited on`);
  });

  it("keeps balance transfer and previous balance notes in the detail line", () => {
    const html = render(
      stmt({ carriedForwardIn: 4000, balanceTransferPortion: 4000, actualAmount: 5420.55 })
    );
    const details = html.slice(html.indexOf('class="stmt-details"'));
    expect(details).toContain("Includes balance transfer $4,000.00 at 0%");
    expect(details).toContain("Previous balance $4,000.00 included in total");
  });

  it("keeps Save on a paid statement only while its cashback is being changed", () => {
    const paid = stmt({ paidAt: "2026-12-15", amountPaid: 500, cashbackAmount: 10 });
    expect(render(paid)).not.toContain(">Save<");
  });

  it("shows $0 as no cashback this month, and a saved amount in the field", () => {
    expect(render(stmt({ cashbackAmount: 0 }))).toContain("No cashback this month");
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

describe("statement amount before cashback (from Dec 2026)", () => {
  const dec = stmt({
    amountBeforeCashback: true,
    statementAmount: 621.53,
    actualAmount: 616.71,
    cashbackAmount: 4.82,
    outstandingBalance: 616.71,
  });

  it("shows the statement due in the box and the amount to pay after cashback", () => {
    const html = render(dec);
    expect(html).toContain('value="621.53"');
    expect(html).toContain("To pay after cashback $616.71");
  });

  it("locks the cashback once a December statement is paid", () => {
    const html = render({ ...dec, paidAt: "2027-01-05", amountPaid: 616.71, outstandingBalance: 0 });
    expect(html).not.toContain(`aria-label="Cashback credited on`);
    expect(html).toContain("$4.82");
    expect(html).not.toContain(">Save<");
  });

  it("labels older statements as entered after cashback", () => {
    const html = render(stmt({ cashbackAmount: 15.98, actualAmount: 1365.08 }));
    expect(html).toContain('value="1365.08"');
    expect(html).toContain("Amount entered after cashback");
  });
});
