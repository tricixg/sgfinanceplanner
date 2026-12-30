import { BT_FEE_EXPENSE_CATEGORY } from "@/lib/other-loans/types";

/** Budget category to start a first tax assessment on: the user's own "Tax", else Tax & Misc Fees. */
export function defaultTaxCategory(categories: string[]): string {
  const named = (name: string) =>
    categories.find((c) => c.trim().toLowerCase() === name.toLowerCase());
  return named("Tax") ?? named(BT_FEE_EXPENSE_CATEGORY) ?? "";
}
