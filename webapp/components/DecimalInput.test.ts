import { describe, expect, it } from "vitest";
import { cleanFloat, parseDecimalInput, roundToStep } from "./DecimalInput";

describe("roundToStep", () => {
  it("rounds to cents without float noise", () => {
    // Math.round(1582.86 / 0.01) * 0.01 === 1582.8600000000001
    expect(roundToStep(1582.86, 0.01)).toBe(1582.86);
    expect(String(roundToStep(1582.86, 0.01))).toBe("1582.86");
    expect(roundToStep(412.7, 0.01)).toBe(412.7);
    expect(roundToStep(550.44, 0.01)).toBe(550.44);
    expect(roundToStep(0.29, 0.01)).toBe(0.29);
  });

  it("rounds extra decimals to the step", () => {
    expect(roundToStep(12.345678, 0.01)).toBe(12.35);
    expect(roundToStep(0.004, 0.01)).toBe(0);
  });

  it("handles whole-number and tiny steps", () => {
    expect(roundToStep(1234, 10)).toBe(1230);
    expect(roundToStep(1.23456789, 1e-7)).toBe(1.2345679);
  });

  it("leaves values alone with no step", () => {
    expect(roundToStep(0.0268)).toBe(0.0268);
  });

  it("every cent value from 0 to 2000 round-trips cleanly", () => {
    for (let c = 0; c <= 200000; c += 7) {
      const typed = parseDecimalInput((c / 100).toFixed(2))!;
      const out = roundToStep(typed, 0.01);
      expect(out.toFixed(2)).toBe((c / 100).toFixed(2));
      expect(String(out).split(".")[1]?.length ?? 0).toBeLessThanOrEqual(2);
    }
  });
});

describe("cleanFloat", () => {
  it("strips float noise from stored values", () => {
    expect(cleanFloat(1582.8600000000001)).toBe(1582.86);
    expect(cleanFloat(34786.920000000006)).toBe(34786.92);
    expect(cleanFloat(594.5799999999999)).toBe(594.58);
    expect(cleanFloat(0.09000000000000341)).toBe(0.09);
    expect(cleanFloat(0.1 + 0.2)).toBe(0.3);
  });

  it("keeps real precision", () => {
    expect(cleanFloat(0.0268)).toBe(0.0268);
    expect(cleanFloat(1.2776)).toBe(1.2776);
    expect(cleanFloat(163.92)).toBe(163.92);
  });
});
