import { describe, expect, it } from "vitest";
import { normalizeCategoryKey, resolveBudgetLineId, type BudgetLineRow } from "@/lib/expenses/budget-match";
import {
  buildBudgetExpenseSummary,
  partitionBudgetLines,
} from "@/lib/expenses/budget-summary";
import type { Expense } from "@/lib/savings/types";

const lines: BudgetLineRow[] = [
  { id: "a1", category: "Household", amount: 500, lineType: "fixed", sortOrder: 0 },
  { id: "a2", category: "Living & variable spend", amount: 800, lineType: "spend", sortOrder: 1 },
  { id: "a3", category: "Investing", amount: 1000, lineType: "invest", sortOrder: 2 },
  { id: "a4", category: "Misc", amount: 0, lineType: "spend", sortOrder: 3 },
];

function expense(partial: Partial<Expense> & Pick<Expense, "id" | "amount">): Expense {
  return {
    id: partial.id,
    userId: "u1",
    amount: partial.amount,
    category: partial.category ?? "",
    budgetLineId: partial.budgetLineId ?? null,
    entrySource: partial.entrySource ?? "manual",
    autoCategory: partial.autoCategory ?? null,
    loanId: partial.loanId ?? null,
    otherLoanId: partial.otherLoanId ?? null,
    insurancePolicyId: partial.insurancePolicyId ?? null,
    ilpPolicyId: partial.ilpPolicyId ?? null,
    subscriptionId: partial.subscriptionId ?? null,
    investmentId: partial.investmentId ?? null,
    bnplId: partial.bnplId ?? null,
    fundId: partial.fundId ?? null,
    financialAccountId: partial.financialAccountId ?? null,
    spentAt: partial.spentAt ?? "2025-05-10",
    note: partial.note ?? "",
    createdAt: partial.createdAt ?? "2025-05-10T00:00:00Z",
  };
}

describe("budget-match", () => {
  it("normalizeCategoryKey trims and lowercases", () => {
    expect(normalizeCategoryKey("  Food  ")).toBe("food");
  });

  it("resolveBudgetLineId matches by id and category name", () => {
    expect(resolveBudgetLineId(lines, "Household", "a1")).toBe("a1");
    expect(resolveBudgetLineId(lines, "household", null)).toBe("a1");
    expect(resolveBudgetLineId(lines, "Investing", null)).toBeNull();
    expect(resolveBudgetLineId(lines, "Unknown", null)).toBeNull();
  });
});

describe("buildBudgetExpenseSummary", () => {
  it("leaves balance transfer principal out of budget spend", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({ id: "e1", amount: 120, budgetLineId: "a1" }),
        expense({ id: "bt", amount: 5000, category: "Balance transfer" }),
        expense({ id: "fee", amount: 75, category: "Balance transfer finance charge" }),
      ],
      []
    );

    expect(summary.uncategorized.expenses.map((e) => e.id)).toEqual(["fee"]);
    expect(summary.uncategorized.spent).toBe(75);
    expect(summary.totals.spent).toBe(195);
  });

  it("sums manual and import spend for fixed/spend categories", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({ id: "e1", amount: 120, budgetLineId: "a1" }),
        expense({ id: "e2", amount: 50, category: "Living & variable spend" }),
      ],
      [
        {
          id: "i1",
          amount: 30,
          spentAt: "2025-05-05",
          category: "Household",
          note: "",
          transactionType: "expense",
        },
        {
          id: "i2",
          amount: 200,
          spentAt: "2025-05-06",
          category: "Investing",
          note: "",
          transactionType: "expense",
        },
      ]
    );

    expect(summary.categories).toHaveLength(2);
    expect(summary.categories[0].spent).toBe(150);
    expect(summary.categories[0].remaining).toBe(350);
    expect(summary.categories[1].spent).toBe(50);
    expect(summary.zeroAllocated).toHaveLength(1);
    expect(summary.zeroAllocated[0].category).toBe("Misc");
    expect(summary.totals.spent).toBe(400);
  });

  it("nets reimbursements against expense amount for budget used only", () => {
    const reimbursements = {
      expense: new Map([["e1", 40]]),
      budget: new Map(),
    };
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [expense({ id: "e1", amount: 100, budgetLineId: "a1" })],
      [],
      undefined,
      reimbursements
    );
    expect(summary.categories[0].spent).toBe(60);
    expect(summary.categories[0].expenses[0].amount).toBe(100);
    expect(summary.categories[0].expenses[0].reimbursedAmount).toBe(40);
  });

  it("counts only your share of an expense a travel companion paid", () => {
    const reimbursements = {
      expense: new Map(),
      budget: new Map(),
      othersShare: new Map([["e1", 70]]),
    };
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [expense({ id: "e1", amount: 100, budgetLineId: "a1" })],
      [],
      undefined,
      reimbursements
    );
    expect(summary.categories[0].spent).toBe(30);
    expect(summary.categories[0].expenses[0].reimbursedAmount).toBe(0);
  });

  it("attaches zero reimbursedAmount when no reimbursements exist", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({ id: "e1", amount: 100, budgetLineId: "a1" }),
        expense({ id: "e2", amount: 25, category: "Coffee" }),
      ],
      []
    );
    expect(summary.categories[0].expenses[0].reimbursedAmount).toBe(0);
    expect(summary.uncategorized.expenses[0].reimbursedAmount).toBe(0);
  });

  it("puts unmatched spend in uncategorized", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [expense({ id: "e1", amount: 25, category: "Coffee" })],
      []
    );
    expect(summary.uncategorized.spent).toBe(25);
  });

  it("ignores income imports for spent totals", () => {
    const summary = buildBudgetExpenseSummary("2025-05", lines, [], [
      {
        id: "i1",
        amount: 500,
        spentAt: "2025-05-01",
        category: "Household",
        note: "",
        transactionType: "income",
      },
    ]);
    expect(summary.categories[0].spent).toBe(0);
  });

  it("excludes auto-category expenses from user buckets and uncategorized", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({ id: "e1", amount: 200, autoCategory: "debt", loanId: "loan-1" }),
        expense({ id: "e2", amount: 50, budgetLineId: "a1" }),
      ],
      []
    );
    expect(summary.uncategorized.spent).toBe(0);
    expect(summary.categories[0].spent).toBe(50);
  });

  it("builds computed debt/insurance/ilp buckets from auto expenses", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({ id: "d1", amount: 300, autoCategory: "debt", loanId: "l1" }),
        expense({ id: "i1", amount: 80, autoCategory: "insurance", insurancePolicyId: "p1" }),
        expense({ id: "p1", amount: 120, autoCategory: "ilp", ilpPolicyId: "ilp1" }),
      ],
      [],
      { debt: 500, insurance: 100, ilp: 150 }
    );

    expect(summary.computedCategories).toHaveLength(3);
    const debt = summary.computedCategories.find((c) => c.autoCategory === "debt")!;
    expect(debt.spent).toBe(300);
    expect(debt.remaining).toBe(200);
    expect(debt.expenses).toHaveLength(1);

    const ins = summary.computedCategories.find((c) => c.autoCategory === "insurance")!;
    expect(ins.spent).toBe(80);
    expect(ins.remaining).toBe(20);

    const ilp = summary.computedCategories.find((c) => c.autoCategory === "ilp")!;
    expect(ilp.spent).toBe(120);
    expect(ilp.remaining).toBe(30);
  });

  it("adds a Buy Now Pay Later bucket when a bnpl allocation is given", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      [],
      [expense({ id: "b1", amount: 120, autoCategory: "bnpl", bnplId: "plan-1" })],
      [],
      { debt: 0, insurance: 0, ilp: 0, bnpl: 200 }
    );
    const bnpl = summary.computedCategories.find((c) => c.autoCategory === "bnpl")!;
    expect(bnpl.category).toBe("Buy Now Pay Later");
    expect(bnpl.allocated).toBe(200);
    expect(bnpl.spent).toBe(120);
    expect(bnpl.remaining).toBe(80);
    expect(summary.uncategorized.spent).toBe(0);
  });

  it("routes a linked subscription expense into its real category, not a computed bucket", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({
          id: "s1",
          amount: 15,
          autoCategory: "subscription",
          subscriptionId: "sub1",
          budgetLineId: "a1",
          category: "Household",
        }),
      ],
      [],
      { debt: 0, insurance: 0, ilp: 0 }
    );
    expect(summary.computedCategories.find((c) => c.autoCategory === "subscription")).toBeUndefined();
    expect(summary.categories.find((c) => c.budgetLineId === "a1")?.spent).toBe(15);
  });

  it("routes an unlinked subscription expense into uncategorized", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({
          id: "s2",
          amount: 20,
          autoCategory: "subscription",
          subscriptionId: "sub2",
          category: "Other Recurring",
        }),
      ],
      [],
      { debt: 0, insurance: 0, ilp: 0 }
    );
    expect(summary.uncategorized.spent).toBe(20);
  });

  it("routes a linked invest expense into its real category, not a computed bucket", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({
          id: "v1",
          amount: 200,
          autoCategory: "invest",
          investmentId: "inv1",
          fundId: "fund1",
          budgetLineId: "a2",
          category: "Living & variable spend",
        }),
      ],
      [],
      { debt: 0, insurance: 0, ilp: 0 }
    );
    expect(summary.computedCategories.find((c) => c.autoCategory === "invest")).toBeUndefined();
    expect(summary.categories.find((c) => c.budgetLineId === "a2")?.spent).toBe(200);
  });

  it("routes an unlinked invest expense into uncategorized", () => {
    const summary = buildBudgetExpenseSummary(
      "2025-05",
      lines,
      [
        expense({
          id: "v2",
          amount: 50,
          autoCategory: "invest",
          investmentId: "inv2",
          fundId: "fund2",
          category: "Invest",
        }),
      ],
      [],
      { debt: 0, insurance: 0, ilp: 0 }
    );
    expect(summary.uncategorized.spent).toBe(50);
  });
});

describe("partitionBudgetLines", () => {
  it("splits allocated vs zero", () => {
    const { allocated, zeroAllocated } = partitionBudgetLines([
      { amt: 100 },
      { amt: 0 },
      { amt: 50 },
    ]);
    expect(allocated).toHaveLength(2);
    expect(zeroAllocated).toHaveLength(1);
  });
});

describe("inactive budget lines", () => {
  const withInactive: BudgetLineRow[] = [
    ...lines,
    { id: "z1", category: "Old", amount: 0, lineType: "spend", sortOrder: 4, inactive: true },
  ];

  it("hides inactive lines with no spend", () => {
    const s = buildBudgetExpenseSummary("2025-05", withInactive, [], []);
    expect(s.categories.find((c) => c.budgetLineId === "z1")).toBeUndefined();
    expect(s.zeroAllocated.find((c) => c.budgetLineId === "z1")).toBeUndefined();
  });

  it("keeps inactive lines that have spend, allocation 0", () => {
    const base = buildBudgetExpenseSummary("2025-05", withInactive, [], []);
    const s = buildBudgetExpenseSummary(
      "2025-05",
      withInactive,
      [expense({ id: "e9", amount: 40, budgetLineId: "z1" })],
      []
    );
    const row = s.zeroAllocated.find((c) => c.budgetLineId === "z1");
    expect(row?.allocated).toBe(0);
    expect(row?.spent).toBe(40);
    expect(s.totals.spent).toBe(base.totals.spent + 40);
    expect(s.totals.allocated).toBe(base.totals.allocated);
  });
});
