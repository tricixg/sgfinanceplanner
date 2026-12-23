import { describe, expect, it } from "vitest";
import {
  planBtAllocations,
  planCardPayment,
  splitCardPaymentAmount,
} from "@/lib/credit-cards/card-statements/pay";

describe("splitCardPaymentAmount", () => {
  it("allocates overflow to balance transfer after non-BT is covered", () => {
    const { payToNonBt, btPayment } = splitCardPaymentAmount(1200, 1500, 800);
    expect(payToNonBt).toBe(700);
    expect(btPayment).toBe(500);
  });

  it("allocates nothing to BT when payment fits non-BT only", () => {
    const { btPayment } = splitCardPaymentAmount(500, 1500, 800);
    expect(btPayment).toBe(0);
  });
});

describe("planBtAllocations", () => {
  it("fills loans in order, never more than each owes", () => {
    expect(
      planBtAllocations(
        [
          { id: "a", outstanding: 300 },
          { id: "b", outstanding: 500 },
        ],
        700
      )
    ).toEqual([
      { loanId: "a", amount: 300 },
      { loanId: "b", amount: 400 },
    ]);
  });

  it("skips paid-off loans and returns nothing for a zero BT part", () => {
    expect(planBtAllocations([{ id: "a", outstanding: 0 }, { id: "b", outstanding: 50 }], 20)).toEqual([
      { loanId: "b", amount: 20 },
    ]);
    expect(planBtAllocations([{ id: "a", outstanding: 300 }], 0)).toEqual([]);
  });
});

describe("planCardPayment", () => {
  // The audit's FIN-01 examples: the split is now computed once and stored with
  // the payment, so undo reverses exactly these amounts.
  it.each([
    [1000, 300, 1000, 300],
    [3000, 1200, 3000, 1200],
    [1500, 800, 1200, 500],
    [1000, 300, 900, 200],
    [800, 800, 800, 800],
    [1000, 300, 700, 0],
  ])("statement %s incl. BT %s, pay %s: %s to the balance transfer", (statement, bt, amount, toBt) => {
    const allocs = planCardPayment(amount, statement, [{ id: "bt", outstanding: bt }]);
    const total = allocs.reduce((s, a) => s + a.amount, 0);
    expect(total).toBe(toBt);
  });

  it("splits cents exactly", () => {
    const allocs = planCardPayment(1000.33, 1234.56, [{ id: "bt", outstanding: 400.01 }]);
    expect(allocs).toEqual([{ loanId: "bt", amount: 165.78 }]);
  });
});
