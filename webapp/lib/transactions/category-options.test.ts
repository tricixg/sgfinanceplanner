import { describe, expect, it } from "vitest";
import { transactionCategoryOptions } from "@/lib/transactions/category-options";

describe("transactionCategoryOptions", () => {
  it("lists each allowed name once and skips blanks", () => {
    expect(transactionCategoryOptions(["Household", "", "household", "Food"], [""])).toEqual([
      { value: "Household", known: true },
      { value: "Food", known: true },
    ]);
  });

  it("keeps a current value that isn't an allowed name", () => {
    expect(transactionCategoryOptions(["Food"], ["Old import"])).toEqual([
      { value: "Food", known: true },
      { value: "Old import", known: false },
    ]);
  });

  it("shows a current value that differs only by case once, as stored", () => {
    expect(transactionCategoryOptions(["Household"], ["household "])).toEqual([
      { value: "household ", known: true },
    ]);
  });
});
