import { parseTravelExpenseParts } from "@/lib/travel/notes";
import { describe, expect, it } from "vitest";
import {
  allocateSettlementToExpenses,
  settlementDepositOccurredAt,
  travelCompanionRepaymentNote,
  travelReimbursementDepositNote,
} from "@/lib/travel/settlement-ledger";

describe("travelReimbursementDepositNote", () => {
  it("formats lump reimbursement note with trip name", () => {
    expect(travelReimbursementDepositNote("Japan 2026")).toBe(
      "lump reimbursement: Japan 2026"
    );
  });

  it("trims trip name", () => {
    expect(travelReimbursementDepositNote("  Bali  ")).toBe("lump reimbursement: Bali");
  });
});

describe("settlementDepositOccurredAt", () => {
  const now = new Date("2026-06-11T06:30:00.000Z"); // 14:30 SGT on 2026-06-11

  it("uses current SGT time when settlement date is today", () => {
    expect(settlementDepositOccurredAt("2026-06-11", now)).toBe(
      "2026-06-11T14:30:00+08:00"
    );
  });

  it("uses noon SGT on past settlement dates", () => {
    expect(settlementDepositOccurredAt("2026-06-10", now)).toBe(
      "2026-06-10T12:00:00+08:00"
    );
  });
});

describe("allocateSettlementToExpenses", () => {
  const exp = (
    id: string,
    spentAt: string,
    amount: number,
    shares: Array<[string | null, number]>,
    opts: { paidBy?: string | null; reimbursed?: number } = {}
  ) => ({
    id,
    amount,
    spentAt,
    spentTime: null,
    reimbursedAmount: opts.reimbursed ?? 0,
    split: {
      paidByCompanionId: opts.paidBy ?? null,
      shares: shares.map(([companionId, shareAmount]) => ({ companionId, shareAmount })),
    },
  });

  it("links the companion's share to the expense they owe on", () => {
    const r = allocateSettlementToExpenses(
      "amy",
      [exp("hotel", "2026-06-01", 300, [[null, 150], ["amy", 150]])],
      0,
      150
    );
    expect(r).toEqual({ allocations: [{ expenseId: "hotel", amount: 150 }], unallocated: 0 });
  });

  it("covers oldest shares first and skips what earlier settlements already paid", () => {
    const expenses = [
      exp("dinner", "2026-06-03", 90, [[null, 30], ["amy", 30], ["ben", 30]]),
      exp("hotel", "2026-06-01", 300, [[null, 150], ["amy", 150]]),
    ];
    const r = allocateSettlementToExpenses("amy", expenses, 100, 80);
    expect(r.allocations).toEqual([
      { expenseId: "hotel", amount: 50 },
      { expenseId: "dinner", amount: 30 },
    ]);
    expect(r.unallocated).toBe(0);
  });

  it("ignores expenses the companion paid or has no share in, and returns overpayment", () => {
    const expenses = [
      exp("taxi", "2026-06-01", 40, [[null, 20], ["amy", 20]], { paidBy: "amy" }),
      exp("museum", "2026-06-02", 20, [[null, 10], ["ben", 10]]),
      exp("lunch", "2026-06-02", 50, [[null, 25], ["amy", 25]]),
    ];
    const r = allocateSettlementToExpenses("amy", expenses, 0, 40);
    expect(r.allocations).toEqual([{ expenseId: "lunch", amount: 25 }]);
    expect(r.unallocated).toBe(15);
  });

  it("does not reimburse more than is left on the expense", () => {
    const r = allocateSettlementToExpenses(
      "amy",
      [exp("hotel", "2026-06-01", 300, [[null, 150], ["amy", 150]], { reimbursed: 200 })],
      0,
      150
    );
    expect(r).toEqual({ allocations: [{ expenseId: "hotel", amount: 100 }], unallocated: 50 });
  });
});

describe("travelCompanionRepaymentNote", () => {
  it("is not picked up as a trip expense (no double count on the trip page)", () => {
    const note = travelCompanionRepaymentNote("Japan 2026", "Amy");
    expect(note).toBe("paid back Amy: Japan 2026");
    expect(parseTravelExpenseParts("Japan 2026", note)).toBeNull();
  });
});
