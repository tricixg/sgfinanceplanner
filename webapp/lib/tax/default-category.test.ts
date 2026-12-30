import { describe, expect, it } from "vitest";
import type { BudgetItem } from "@/lib/types";
import { defaultTaxCategory } from "./default-category";

const line = (cat: string, o: Partial<BudgetItem> = {}): BudgetItem => ({ cat, amt: 0, type: "spend", ...o });

describe("defaultTaxCategory", () => {
  it("follows Tax & Misc Fees after a rename", () => {
    expect(defaultTaxCategory([line("Food"), line("Government", { systemKey: "tax_misc" })])).toBe("Government");
  });
  it("finds Tax & Misc Fees by name, any case", () => {
    expect(defaultTaxCategory([line("tax & misc fees")])).toBe("tax & misc fees");
  });
  it("prefers the user's own Tax category", () => {
    expect(defaultTaxCategory([line("Tax & Misc Fees", { systemKey: "tax_misc" }), line("Tax")])).toBe("Tax");
  });
  it("picks none when neither exists", () => {
    expect(defaultTaxCategory([line("Food")])).toBe("");
  });
});
