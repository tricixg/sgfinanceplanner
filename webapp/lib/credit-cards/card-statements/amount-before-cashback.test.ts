import { describe, expect, it } from "vitest";
import { statementAmountPatch } from "./load";

const legacy = { amountBeforeCashback: false, statementAmount: null };
const dec = { amountBeforeCashback: true, statementAmount: null as number | null };

describe("statementAmountPatch", () => {
  it("older statements: the keyed amount is the amount to pay; cashback doesn't touch it", () => {
    expect(statementAmountPatch(legacy, { keyedAmount: 616.71, cashback: 4.82, cashbackChanging: true }))
      .toEqual({ actual_amount: 616.71 });
    expect(statementAmountPatch(legacy, { cashback: 4.82, cashbackChanging: true })).toEqual({});
  });

  it("from Dec 2026: amount to pay = statement due - cashback", () => {
    expect(statementAmountPatch(dec, { keyedAmount: 621.53, cashback: 4.82, cashbackChanging: true }))
      .toEqual({ statement_amount: 621.53, actual_amount: 616.71 });
  });

  it("no cashback yet: amount to pay is the statement due", () => {
    expect(statementAmountPatch(dec, { keyedAmount: 621.53, cashback: null, cashbackChanging: false }))
      .toEqual({ statement_amount: 621.53, actual_amount: 621.53 });
  });

  it("changing only the cashback recomputes from the saved statement due", () => {
    expect(
      statementAmountPatch(
        { amountBeforeCashback: true, statementAmount: 621.53 },
        { cashback: 5, cashbackChanging: true }
      )
    ).toEqual({ statement_amount: 621.53, actual_amount: 616.53 });
  });

  it("nothing to change without an amount or a cashback change", () => {
    expect(
      statementAmountPatch({ amountBeforeCashback: true, statementAmount: 621.53 }, { cashback: 4.82, cashbackChanging: false })
    ).toEqual({});
    expect(statementAmountPatch(dec, { cashback: 4.82, cashbackChanging: true })).toEqual({});
  });

  it("refuses cashback larger than the statement due", () => {
    expect(() =>
      statementAmountPatch(dec, { keyedAmount: 3, cashback: 4.82, cashbackChanging: true })
    ).toThrow("Cashback can't be more than the statement amount");
  });
});
