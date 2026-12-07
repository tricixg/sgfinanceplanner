import { describe, expect, it } from "vitest";
import {
  buildExpenseLines,
  classifyCategory,
  expensesByTier,
  nominalExpensesAt,
  realExpensesAt,
  retirementGroupTotals,
  scaleTiers,
  sumGroups,
} from "./expenses";
import { defaultFirePlan } from "./plan";

describe("classifyCategory", () => {
  it("maps common Singapore budget labels to groups", () => {
    expect(classifyCategory("Groceries").group).toBe("food");
    expect(classifyCategory("Hawker & dining").group).toBe("food");
    expect(classifyCategory("Grab / MRT").group).toBe("transport");
    expect(classifyCategory("Town council & SP utilities").group).toBe("housing");
    expect(classifyCategory("Dental").group).toBe("healthcare");
    expect(classifyCategory("Insurance premiums").group).toBe("insurance");
    expect(classifyCategory("Parents allowance").group).toBe("family");
    expect(classifyCategory("Japan trip").group).toBe("travel");
    expect(classifyCategory("Netflix").group).toBe("lifestyle");
    expect(classifyCategory("Something odd").group).toBe("other");
  });

  it("flags spending that usually stops at retirement", () => {
    expect(classifyCategory("Loan instalments").endsAtRetirement).toBe(true);
    expect(classifyCategory("Work commute").endsAtRetirement).toBe(true);
    expect(classifyCategory("Investing").endsAtRetirement).toBe(true);
    expect(classifyCategory("Groceries").endsAtRetirement).toBe(false);
  });
});

const CATS = [
  { id: "a", label: "Groceries", monthly: 800 },
  { id: "b", label: "Travel", monthly: 400 },
  { id: "c", label: "Medical", monthly: 100 },
  { id: "d", label: "Loan instalments", monthly: 600 },
  { id: "e", label: "Zero", monthly: 0 },
];

describe("buildExpenseLines", () => {
  it("drops empty categories, applies saved edits and adds custom lines", () => {
    const plan = defaultFirePlan();
    plan.expenseOverrides = { b: { retirementMonthly: 700 }, d: { endsAtRetirement: false, group: "housing" } };
    plan.customExpenses = [{ id: "x", label: "Golf", group: "lifestyle", monthly: 200 }];
    const lines = buildExpenseLines(CATS, plan);
    expect(lines.map((l) => l.id)).toEqual(["a", "b", "c", "d", "x"]);
    expect(lines.find((l) => l.id === "b")!.retirementMonthly).toBe(700);
    expect(lines.find((l) => l.id === "d")).toMatchObject({ endsAtRetirement: false, group: "housing", guessed: false });
    expect(lines.find((l) => l.id === "x")).toMatchObject({ custom: true, currentMonthly: 0, retirementMonthly: 200 });
  });
});

describe("budget tiers", () => {
  const plan = defaultFirePlan();
  const lines = buildExpenseLines(CATS, plan);

  it("excludes lines that end at retirement", () => {
    const g = retirementGroupTotals(lines, "comfortable", plan);
    expect(sumGroups(g)).toBe(1300); // 800 + 400 + 100; loan dropped
  });

  it("basic keeps essentials and halves discretionary spend; premium lifts both", () => {
    expect(sumGroups(retirementGroupTotals(lines, "basic", plan))).toBe(800 + 100 + 200);
    expect(sumGroups(retirementGroupTotals(lines, "premium", plan))).toBeCloseTo(900 * 1.15 + 400 * 1.75, 8);
  });

  it("splits healthcare out so it can inflate faster", () => {
    const t = expensesByTier(lines, plan);
    expect(t.source).toBe("records");
    expect(t.comfortable).toEqual({ total: 1300 * 12, healthcare: 1200, general: 1300 * 12 - 1200 });
  });

  it("falls back to a manual annual figure, else reports none", () => {
    const manual = expensesByTier([], { ...plan, manualAnnualExpenses: 48_000 });
    expect(manual.source).toBe("manual");
    expect(manual.comfortable.total).toBeCloseTo(48_000, 6);
    expect(manual.basic.total).toBeLessThan(48_000);
    expect(manual.premium.total).toBeGreaterThan(48_000);
    expect(expensesByTier([], plan).source).toBe("none");
  });
});

describe("expenses over time", () => {
  const e = { total: 50_000, healthcare: 5_000, general: 45_000 };

  it("in today's dollars only healthcare drifts (by the gap over general inflation)", () => {
    expect(realExpensesAt(e, 0, 0.025, 0.05)).toBe(50_000);
    expect(realExpensesAt(e, 10, 0.025, 0.025)).toBeCloseTo(50_000, 8);
    expect(realExpensesAt(e, 10, 0.025, 0.05)).toBeCloseTo(45_000 + 5_000 * Math.pow(1.05 / 1.025, 10), 6);
  });

  it("nominal = real × the general inflation index (inflation applied once)", () => {
    const years = 17;
    const nominal = nominalExpensesAt(e, years, 0.025, 0.05);
    const real = realExpensesAt(e, years, 0.025, 0.05);
    expect(nominal / Math.pow(1.025, years)).toBeCloseTo(real, 6);
  });
});

describe("scaleTiers", () => {
  it("scales every tier and its healthcare share by the same factor", () => {
    const plan = defaultFirePlan();
    const t = expensesByTier(buildExpenseLines(CATS, plan), plan);
    const s = scaleTiers(t, 1.5);
    expect(s.comfortable.total).toBeCloseTo(t.comfortable.total * 1.5, 8);
    expect(s.basic.healthcare).toBeCloseTo(t.basic.healthcare * 1.5, 8);
    expect(s.source).toBe("records");
    expect(scaleTiers(t, 0)).toBe(t);
  });
});
