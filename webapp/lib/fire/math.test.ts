import { describe, expect, it } from "vitest";
import {
  baristaFireNumber,
  coastFireNumber,
  deflate,
  fireNumber,
  inflate,
  monthlyRate,
  netReturn,
  progressRatio,
  realReturn,
  savingsRate,
  withdrawalRateTable,
} from "./math";

describe("rates", () => {
  it("monthly rate compounds back to exactly the annual rate", () => {
    for (const annual of [0, 0.025, 0.065, -0.2]) {
      expect(Math.pow(1 + monthlyRate(annual), 12) - 1).toBeCloseTo(annual, 12);
    }
  });

  it("fees are a drag on the return, not a subtraction from it", () => {
    expect(netReturn(0.065, 0.004)).toBeCloseTo(1.065 * 0.996 - 1, 12);
    expect(netReturn(0.05, 0)).toBeCloseTo(0.05, 12);
    expect(netReturn(0.05, -1)).toBeCloseTo(0.05, 12); // negative fee ignored
  });

  it("real return uses the Fisher relation", () => {
    expect(realReturn(0.06, 0.02)).toBeCloseTo(1.06 / 1.02 - 1, 12);
    expect(realReturn(0.02, 0.02)).toBeCloseTo(0, 12);
  });

  it("inflate and deflate are inverses", () => {
    expect(deflate(inflate(1000, 0.025, 20), 0.025, 20)).toBeCloseTo(1000, 8);
  });
});

describe("FIRE numbers", () => {
  it("FIRE number = annual expenses ÷ withdrawal rate", () => {
    expect(fireNumber(40_000, 0.04)).toBe(1_000_000);
    expect(fireNumber(42_000, 0.035)).toBeCloseTo(1_200_000, 6);
  });

  it("handles zero, negative and invalid inputs safely", () => {
    expect(fireNumber(0, 0.04)).toBe(0);
    expect(fireNumber(-500, 0.04)).toBe(0);
    expect(fireNumber(40_000, 0)).toBeNull();
    expect(fireNumber(40_000, -0.01)).toBeNull();
    expect(fireNumber(40_000, Number.NaN)).toBeNull();
  });

  it("Coast FIRE discounts the target by the real return", () => {
    expect(coastFireNumber(1_000_000, 0.05, 20)).toBeCloseTo(1_000_000 / Math.pow(1.05, 20), 4);
    expect(coastFireNumber(1_000_000, 0.05, 0)).toBe(1_000_000);
    expect(coastFireNumber(1_000_000, 0.05, -3)).toBe(1_000_000); // already past retirement age
    expect(coastFireNumber(0, 0.05, 10)).toBe(0);
  });

  it("Barista FIRE only funds the gap part-time work leaves", () => {
    expect(baristaFireNumber(48_000, 18_000, 0.04)).toBe(750_000);
    expect(baristaFireNumber(20_000, 30_000, 0.04)).toBe(0);
  });

  it("progress and savings rate", () => {
    expect(progressRatio(250_000, 1_000_000)).toBe(0.25);
    expect(progressRatio(-10, 1_000_000)).toBe(0);
    expect(progressRatio(10, 0)).toBeNull();
    expect(progressRatio(10, null)).toBeNull();
    expect(savingsRate(8_000, 5_000)).toBeCloseTo(0.375, 12);
    expect(savingsRate(0, 100)).toBeNull();
  });

  it("withdrawal-rate table compares 3%, 3.5%, 4% and a custom rate, sorted", () => {
    const rows = withdrawalRateTable(36_000, 0.0325);
    expect(rows.map((r) => r.rate)).toEqual([0.03, 0.0325, 0.035, 0.04]);
    expect(rows.find((r) => r.custom)?.fireNumber).toBeCloseTo(36_000 / 0.0325, 6);
    // A custom rate equal to a preset is not duplicated.
    expect(withdrawalRateTable(36_000, 0.04)).toHaveLength(3);
  });
});
