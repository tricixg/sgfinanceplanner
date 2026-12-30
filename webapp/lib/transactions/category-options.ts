import { normalizeCategoryKey } from "@/lib/expenses/budget-match";

export type CategoryOption = { value: string; known: boolean };

/**
 * Choices for a transaction's category dropdown: each allowed name once, plus the
 * values already in use (`keep`), so opening an older transaction never changes its
 * category. A kept value that differs from an allowed name only by case or spacing
 * replaces that name instead of showing twice. `known` is false for a kept value
 * that isn't an allowed name.
 */
export function transactionCategoryOptions(allowed: string[], keep: string[]): CategoryOption[] {
  const options = new Map<string, CategoryOption>();
  for (const name of allowed) {
    const key = normalizeCategoryKey(name);
    if (key && !options.has(key)) options.set(key, { value: name, known: true });
  }
  for (const name of keep) {
    const key = normalizeCategoryKey(name);
    if (key) options.set(key, { value: name, known: options.get(key)?.known ?? false });
  }
  return [...options.values()];
}
