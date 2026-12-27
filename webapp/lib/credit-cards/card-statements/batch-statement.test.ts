import { describe, expect, it } from "vitest";
import type { DbCardStatement } from "./mappers";
import { currentBatchMonth, findStatementForBatchOffset } from "./batch-statement";

function stmt(close: string): DbCardStatement {
  return {
    id: close,
    userId: "u",
    creditCardId: "c",
    statementCloseDate: close,
    cycleStartDate: "2026-01-01",
    cycleEndDate: close,
    paymentDueDate: "2026-02-01",
    carriedForwardIn: 0,
    actualAmount: null,
    amountIncludesPriorBalance: false,
    amountBeforeCashback: false,
    statementAmount: null,
    minimumDue: null,
    trackedAmount: 0,
    amountPaid: 0,
    interestAccrued: 0,
    paidAt: null,
    paymentFinancialAccountId: null,
    paymentSavingsTransactionId: null,
  };
}

describe("statement batches", () => {
  const day12 = [stmt("2026-05-12"), stmt("2026-06-12")];
  const day21 = [stmt("2026-05-21"), stmt("2026-06-21")];

  it("moves every card to the new month once the first card's statement closes", () => {
    expect(currentBatchMonth([day12, day21], "2026-06-11")).toBe("2026-05");
    expect(currentBatchMonth([day12, day21], "2026-06-12")).toBe("2026-06");
    expect(currentBatchMonth([day12, day21], "2026-07-05")).toBe("2026-06");
  });

  it("finds each card's statement by month, whatever day it closed on", () => {
    expect(findStatementForBatchOffset(day12, "2026-06", 0)?.statementCloseDate).toBe("2026-06-12");
    expect(findStatementForBatchOffset(day21, "2026-06", 1)?.statementCloseDate).toBe("2026-05-21");
    expect(findStatementForBatchOffset(day21, "2026-01", 1)).toBeUndefined();
  });
});
