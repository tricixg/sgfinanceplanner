import { describe, expect, it } from "vitest";
import { ageLabel, money, pct, placeLabels } from "./shared";

describe("FIRE formatters", () => {
  it("formats money compactly and handles bad input", () => {
    expect(money(1_400_000)).toBe("$1.40M");
    expect(money(12_345_678)).toBe("$12.3M");
    expect(money(254_400)).toBe("$254k");
    expect(money(7_200)).toBe("$7,200");
    expect(money(-15_000)).toBe("-$15k");
    expect(money(null)).toBe("—");
    expect(money(Number.NaN)).toBe("—");
  });

  it("formats percentages and ages", () => {
    expect(pct(0.0912)).toBe("9%");
    expect(pct(0.035, 1)).toBe("3.5%");
    expect(pct(null)).toBe("—");
    expect(ageLabel(55)).toBe("55");
    expect(ageLabel(55.14)).toBe("55.1");
    expect(ageLabel(null)).toBe("—");
  });
});

describe("placeLabels", () => {
  it("keeps spaced labels on one row", () => {
    expect(placeLabels([10, 40, 80]).map((p) => p.row)).toEqual([0, 0, 0]);
  });

  it("drops a crowded label to the second row, whatever the input order", () => {
    // Lean 68% and Regular 77% are too close; Coast 41% and Fat 100% are not.
    expect(placeLabels([41, 68, 77, 100]).map((p) => p.row)).toEqual([0, 0, 1, 0]);
    expect(placeLabels([77, 41, 100, 68]).map((p) => p.row)).toEqual([1, 0, 0, 0]);
  });
});
