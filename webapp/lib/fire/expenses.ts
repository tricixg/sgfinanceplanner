import {
  ESSENTIAL_GROUPS,
  FIRE_EXPENSE_GROUPS,
  type BudgetTier,
  type FireExpenseGroup,
  type FirePlan,
} from "./plan";

/**
 * Retirement expense planner. Starts from the user's actual monthly spending by category (the same
 * analytics the dashboard and Past Cashflow use), lets each line be re-grouped, resized or dropped
 * at retirement, adds custom retirement lines, and scales discretionary spend into basic /
 * comfortable / premium budgets. All amounts are monthly, in today's dollars.
 */

export type SpendingCategoryInput = { id: string; label: string; monthly: number };

export type FireExpenseLine = {
  id: string;
  label: string;
  group: FireExpenseGroup;
  /** Average monthly spend now (0 for custom lines). */
  currentMonthly: number;
  /** Planned monthly spend in retirement (comfortable budget), before tier scaling. */
  retirementMonthly: number;
  endsAtRetirement: boolean;
  custom: boolean;
  /** True when the group / end flag came from the keyword guess, not the user. */
  guessed: boolean;
};

type Rule = { group: FireExpenseGroup; words: string[] };

// Order matters: the first rule with a matching word wins.
const RULES: Rule[] = [
  { group: "insurance", words: ["insurance", "premium", "ilp", "policy", "medishield", "integrated shield"] },
  { group: "healthcare", words: ["medical", "health", "doctor", "dental", "dentist", "clinic", "hospital", "pharmacy", "medicine", "physio", "optical", "gp "] },
  { group: "travel", words: ["travel", "trip", "holiday", "flight", "hotel", "vacation", "airbnb", "overseas"] },
  { group: "family", words: ["family", "parent", "allowance", "kid", "child", "baby", "tuition", "school", "pet", "elderly", "maid", "helper"] },
  { group: "housing", words: ["rent", "mortgage", "house", "home", "household", "utilit", "conservancy", "electric", "water", "gas", "internet", "wifi", "broadband", "town council", "property", "hdb", "bto", "renovat", "furniture", "telco", "mobile plan", "phone bill"] },
  { group: "food", words: ["food", "grocer", "dining", "meal", "restaurant", "eat", "cafe", "coffee", "hawker", "drink", "supermarket", "lunch", "dinner", "breakfast"] },
  { group: "transport", words: ["transport", "grab", "taxi", "mrt", "bus", "car", "petrol", "fuel", "parking", "erp", "gojek", "commut", "ez-link", "ezlink", "simplygo", "ride"] },
  { group: "lifestyle", words: ["entertain", "shopping", "subscription", "gym", "fitness", "hobby", "leisure", "cloth", "beauty", "game", "gift", "personal", "netflix", "spotify", "stream", "sport", "fun", "living", "variable", "misc"] },
];

/** Spending that usually stops when work stops. */
const ENDS_WORDS = ["loan", "instalment", "installment", "debt", "commut", "work", "office", "invest", "saving", "bnpl", "cpf", "srs", "tax"];

function hasWord(label: string, words: string[]): boolean {
  const l = ` ${label.toLowerCase()} `;
  return words.some((w) => l.includes(w));
}

/** Best guess at a FIRE group for a budget/spending category label. */
export function classifyCategory(label: string): { group: FireExpenseGroup; endsAtRetirement: boolean } {
  const rule = RULES.find((r) => hasWord(label, r.words));
  return { group: rule?.group ?? "other", endsAtRetirement: hasWord(label, ENDS_WORDS) };
}

/** Merge recorded categories, saved edits and custom lines into the planner's line list. */
export function buildExpenseLines(
  categories: readonly SpendingCategoryInput[],
  plan: Pick<FirePlan, "expenseOverrides" | "customExpenses">
): FireExpenseLine[] {
  const lines: FireExpenseLine[] = categories
    .filter((c) => c.monthly > 0 && Number.isFinite(c.monthly))
    .map((c) => {
      const guess = classifyCategory(c.label);
      const o = plan.expenseOverrides[c.id] ?? {};
      return {
        id: c.id,
        label: c.label,
        group: o.group ?? guess.group,
        currentMonthly: c.monthly,
        retirementMonthly: o.retirementMonthly ?? c.monthly,
        endsAtRetirement: o.endsAtRetirement ?? guess.endsAtRetirement,
        custom: false,
        guessed: o.group == null && o.endsAtRetirement == null,
      };
    });
  for (const c of plan.customExpenses) {
    lines.push({
      id: c.id,
      label: c.label || "New expense",
      group: c.group,
      currentMonthly: 0,
      retirementMonthly: Math.max(0, c.monthly),
      endsAtRetirement: false,
      custom: true,
      guessed: false,
    });
  }
  return lines;
}

export type GroupTotals = Record<FireExpenseGroup, number>;

function emptyGroups(): GroupTotals {
  return Object.fromEntries(FIRE_EXPENSE_GROUPS.map((g) => [g, 0])) as GroupTotals;
}

/** Monthly retirement spending by group for a budget tier (lines that end at retirement excluded). */
export function retirementGroupTotals(
  lines: readonly FireExpenseLine[],
  tier: BudgetTier,
  plan: Pick<FirePlan, "tierMultipliers">
): GroupTotals {
  const m = plan.tierMultipliers[tier];
  const out = emptyGroups();
  for (const l of lines) {
    if (l.endsAtRetirement) continue;
    const mult = ESSENTIAL_GROUPS.has(l.group) ? m.essential : m.discretionary;
    out[l.group] += Math.max(0, l.retirementMonthly) * mult;
  }
  return out;
}

export function currentGroupTotals(lines: readonly FireExpenseLine[]): GroupTotals {
  const out = emptyGroups();
  for (const l of lines) out[l.group] += Math.max(0, l.currentMonthly);
  return out;
}

export function sumGroups(g: GroupTotals): number {
  return FIRE_EXPENSE_GROUPS.reduce((s, k) => s + g[k], 0);
}

/**
 * Annual retirement spending in today's dollars, split into healthcare (which inflates at the
 * healthcare rate) and everything else (general inflation).
 */
export type AnnualExpenses = { total: number; healthcare: number; general: number };

export function annualExpensesFromGroups(g: GroupTotals): AnnualExpenses {
  const healthcare = g.healthcare * 12;
  const total = sumGroups(g) * 12;
  return { total, healthcare, general: total - healthcare };
}

/**
 * The planner's expense basis per tier. With no recorded spending, a manual annual figure (the
 * comfortable budget) stands in, assumed to be 8% healthcare, and the other tiers scale from it
 * with the same multipliers (treated as 60% essential).
 */
export function expensesByTier(
  lines: readonly FireExpenseLine[],
  plan: Pick<FirePlan, "tierMultipliers" | "manualAnnualExpenses">
): Record<BudgetTier, AnnualExpenses> & { source: "records" | "manual" | "none" } {
  const hasLines = lines.some((l) => !l.endsAtRetirement && l.retirementMonthly > 0);
  if (hasLines) {
    return {
      basic: annualExpensesFromGroups(retirementGroupTotals(lines, "basic", plan)),
      comfortable: annualExpensesFromGroups(retirementGroupTotals(lines, "comfortable", plan)),
      premium: annualExpensesFromGroups(retirementGroupTotals(lines, "premium", plan)),
      source: "records",
    };
  }
  const manual = plan.manualAnnualExpenses ?? 0;
  const tierOf = (tier: BudgetTier): AnnualExpenses => {
    const m = plan.tierMultipliers[tier];
    const base = plan.tierMultipliers.comfortable;
    const essentialShare = 0.6;
    const scale =
      (essentialShare * m.essential + (1 - essentialShare) * m.discretionary) /
      Math.max(1e-9, essentialShare * base.essential + (1 - essentialShare) * base.discretionary);
    const total = manual * scale;
    const healthcare = manual * 0.08 * (m.essential / Math.max(1e-9, base.essential));
    return { total, healthcare: Math.min(total, healthcare), general: Math.max(0, total - healthcare) };
  };
  return {
    basic: tierOf("basic"),
    comfortable: tierOf("comfortable"),
    premium: tierOf("premium"),
    source: manual > 0 ? "manual" : "none",
  };
}

/**
 * Annual spending `years` from now, in today's dollars. Healthcare grows by the gap between
 * healthcare and general inflation; everything else is flat in real terms (that is what
 * "today's dollars" means — general inflation is applied once, when converting to nominal).
 */
export function realExpensesAt(e: AnnualExpenses, years: number, inflation: number, healthcareInflation: number): number {
  const drift = (1 + healthcareInflation) / (1 + inflation);
  return e.general + e.healthcare * Math.pow(drift, Math.max(0, years));
}

/** Same, in nominal dollars of that year. */
export function nominalExpensesAt(e: AnnualExpenses, years: number, inflation: number, healthcareInflation: number): number {
  const t = Math.max(0, years);
  return e.general * Math.pow(1 + inflation, t) + e.healthcare * Math.pow(1 + healthcareInflation, t);
}

/** Every tier scaled by the same factor (the calculator's "annual expenses" slider). */
export function scaleTiers<T extends Record<BudgetTier, AnnualExpenses>>(t: T, scale: number): T {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  if (k === 1) return t;
  const s = (e: AnnualExpenses): AnnualExpenses => ({
    total: e.total * k,
    healthcare: e.healthcare * k,
    general: e.general * k,
  });
  return { ...t, basic: s(t.basic), comfortable: s(t.comfortable), premium: s(t.premium) };
}
