import { describe, expect, it } from "vitest";
import {
  chunkMonths,
  chunksCovering,
  groupChunkRequests,
  mergeFlows,
  MAX_MONTHS_PER_REQUEST,
} from "./cashflow";
import { buildSpendingAnalytics } from "@/lib/spending/analytics";
import { buildIncomeAnalytics, type LeanDepositRow } from "@/lib/income/analytics";
import type { BudgetLineRow } from "@/lib/expenses/budget-match";
import type { LeanExpenseRow, LeanImportRow } from "@/lib/spending/bucket-spend";
import { addMonthsYm } from "@/lib/finance/calendar";

describe("groupChunkRequests (PERF-04)", () => {
  it("asks for FIRE's three 6-month windows in one 18-month request", () => {
    const chunks = chunksCovering("2025-11", "2026-11");
    expect(chunks).toHaveLength(3);
    expect(groupChunkRequests(chunks)).toEqual([
      { throughYm: "2026-11", months: 18, chunks },
    ]);
  });

  it("never asks for more months than the endpoints allow", () => {
    const chunks = chunksCovering("2024-09", "2026-11"); // 5 chunks, 30 months
    const groups = groupChunkRequests(chunks);
    expect(groups.map((g) => g.months)).toEqual([24, 6]);
    expect(groups.every((g) => g.months <= MAX_MONTHS_PER_REQUEST)).toBe(true);
    expect(groups.flatMap((g) => g.chunks)).toEqual(chunks);
    expect(groups[1]!.throughYm).toBe(chunks[4]!.throughYm);
  });

  it("keeps windows that aren't next to each other in separate requests", () => {
    const [a, , c] = chunksCovering("2025-11", "2026-11");
    expect(groupChunkRequests([a!, c!]).map((g) => g.chunks)).toEqual([[a], [c]]);
  });

  it("lists a chunk's months oldest first", () => {
    expect(chunkMonths({ throughYm: "2026-02", months: 3 })).toEqual([
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
  });
});

/** Small deterministic generator so the comparison covers many months and rows. */
function rng(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

const budgetLines: BudgetLineRow[] = [
  { id: "line-dining", category: "Dining", amount: 500, lineType: "spend", sortOrder: 1 },
  { id: "line-groceries", category: "Groceries", amount: 400, lineType: "spend", sortOrder: 2 },
  { id: "line-rent", category: "Rent", amount: 2000, lineType: "fixed", sortOrder: 0 },
];
const cards = [
  { financialAccountId: "card-a", name: "Card A" },
  { financialAccountId: "card-b", name: "Card B" },
];
const categories = [
  { id: "cat-salary", name: "Salary", slug: "salary" },
  { id: "cat-cb", name: "Cashback", slug: "cashback" },
];
const accounts = [
  { id: "acct-1", name: "Bank" },
  { id: "card-a", name: "Card A" },
];

function sampleData(currentYm: string) {
  const next = rng(42);
  const expenses: LeanExpenseRow[] = [];
  const imports: LeanImportRow[] = [];
  const deposits: LeanDepositRow[] = [];
  for (let m = 0; m < 30; m++) {
    const ym = addMonthsYm(currentYm, -m);
    for (let i = 0; i < 25; i++) {
      const day = String(1 + Math.floor(next() * 28)).padStart(2, "0");
      const line = budgetLines[Math.floor(next() * budgetLines.length)]!;
      expenses.push({
        id: `e-${ym}-${i}`,
        amount: Math.round(next() * 30000) / 100,
        spentAt: `${ym}-${day}`,
        category: line.category,
        budgetLineId: next() < 0.8 ? line.id : null,
        financialAccountId: next() < 0.5 ? "card-a" : next() < 0.5 ? "card-b" : null,
      });
      if (i % 5 === 0) {
        imports.push({
          id: `b-${ym}-${i}`,
          amount: Math.round(next() * 9000) / 100,
          spentAt: `${ym}-${day}`,
          category: "Dining",
          transactionType: "expense",
          financialAccountId: "card-b",
        });
        deposits.push({
          amount: Math.round(next() * 500000) / 100,
          // Late-evening UTC timestamps sit on a month edge in Singapore time.
          occurredAt: `${ym}-${day}T${i % 10 === 0 ? "17" : "04"}:30:00.000Z`,
          incomeCategoryId: i % 2 ? "cat-salary" : "cat-cb",
          accountId: i % 2 ? "acct-1" : "card-a",
          sourceRecordId: i % 3 === 0 ? `src-${i}` : null,
        });
      }
    }
  }
  return { expenses, imports, deposits };
}

function analyticsFor(throughYm: string, months: number, data: ReturnType<typeof sampleData>) {
  const spending = buildSpendingAnalytics({
    throughYm,
    months,
    scope: "all",
    budgetLines,
    expenses: data.expenses,
    imports: data.imports,
    reimbursements: { expense: new Map([["e-x", 5]]), budget: new Map() },
    cards,
  });
  const income = buildIncomeAnalytics({
    throughYm,
    months,
    deposits: data.deposits,
    categories,
    accounts,
    excludeReimbursements: true,
  });
  return { spending, income };
}

describe("one request per group gives the same months as one request per chunk (PERF-04)", () => {
  for (const [label, earliest] of [
    ["FIRE (12 months back)", "2025-11"],
    ["Dashboard at its widest", "2024-09"],
  ] as const) {
    it(label, () => {
      const currentYm = "2026-11";
      const data = sampleData(currentYm);
      const chunks = chunksCovering(earliest, currentYm);

      // Before: one request per 6-month chunk.
      const perChunk = chunks.map((c) => analyticsFor(c.throughYm, c.months, data));
      const before = mergeFlows(
        perChunk.map((r) => r.spending),
        perChunk.map((r) => r.income)
      );

      // After: one request per group, split back into chunks by month.
      const split = groupChunkRequests(chunks).flatMap((g) => {
        const r = analyticsFor(g.throughYm, g.months, data);
        return g.chunks.map((c) => {
          const months = new Set(chunkMonths(c));
          return {
            spending: { monthly: r.spending.monthly.filter((m) => months.has(m.ym)) },
            income: { monthly: r.income.monthly.filter((m) => months.has(m.ym)) },
          };
        });
      });
      const after = mergeFlows(
        split.map((r) => r.spending),
        split.map((r) => r.income)
      );

      expect(after.size).toBe(chunks.length * 6);
      expect([...after.entries()]).toEqual([...before.entries()]);
      // The sample really exercises the comparison.
      expect([...after.values()].every((m) => m.spending > 0 && m.income > 0)).toBe(true);
    });
  }
});
