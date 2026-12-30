import { isExpenseBudgetType } from "@/lib/expenses/budget-match";
import { systemKeyForName } from "@/lib/budget/system-lines";
import type { BudgetItem } from "@/lib/types";

/** Budget category to start a first tax assessment on: the user's own "Tax", else Tax & Misc Fees (whatever it is called now). */
export function defaultTaxCategory(lines: BudgetItem[]): string {
  const usable = lines.filter((l) => isExpenseBudgetType(l.type));
  const line =
    usable.find((l) => l.cat.trim().toLowerCase() === "tax") ??
    usable.find((l) => l.systemKey === "tax_misc") ??
    usable.find((l) => systemKeyForName(l.cat, l.type) === "tax_misc");
  return line?.cat ?? "";
}
