import { describe, expect, it } from "vitest";
import { defaultTaxCategory } from "./default-category";

describe("defaultTaxCategory", () => {
  it("uses Tax & Misc Fees, any case", () => {
    expect(defaultTaxCategory(["Food", "tax & misc fees"])).toBe("tax & misc fees");
  });
  it("prefers the user's own Tax category", () => {
    expect(defaultTaxCategory(["Tax & Misc Fees", "Tax"])).toBe("Tax");
  });
  it("picks none when neither exists", () => {
    expect(defaultTaxCategory(["Food"])).toBe("");
  });
});
