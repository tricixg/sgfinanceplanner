import { describe, expect, it } from "vitest";
import {
  DEFAULT_CATEGORY_EMOJI,
  budgetCue,
  categoryEmoji,
  greetingForHour,
} from "@/lib/ui/emoji";

describe("categoryEmoji", () => {
  it.each([
    ["Food & dining", "🍽️"],
    ["Transport", "🚇"],
    ["Groceries", "🛒"],
    ["Household", "🏠"],
    ["Family allowance", "👪"],
    ["Living & variable spend", "🛒"],
    ["Shopping", "🛍️"],
    ["Healthcare", "🩺"],
    ["Emergency / cash savings", "🪙"],
  ])("matches %s", (name, emoji) => {
    expect(categoryEmoji(name)).toBe(emoji);
  });

  it("matches whole words, not fragments", () => {
    expect(categoryEmoji("Card fees")).toBe(DEFAULT_CATEGORY_EMOJI);
    expect(categoryEmoji("Category X")).toBe(DEFAULT_CATEGORY_EMOJI);
  });

  it("falls back for unknown or empty names", () => {
    expect(categoryEmoji("Zzz")).toBe(DEFAULT_CATEGORY_EMOJI);
    expect(categoryEmoji(undefined)).toBe(DEFAULT_CATEGORY_EMOJI);
  });

  it("does not double up when the user already typed an emoji", () => {
    expect(categoryEmoji("🍕 Food")).toBeNull();
    expect(categoryEmoji("🇯🇵 Trip")).toBeNull();
  });
});

describe("greetingForHour", () => {
  it.each([
    [4, "Good evening"],
    [5, "Good morning"],
    [12, "Good afternoon"],
    [18, "Good evening"],
  ])("hour %i", (hour, text) => expect(greetingForHour(hour)).toBe(text));
});

describe("budgetCue", () => {
  it("covers on track, close and over", () => {
    expect(budgetCue(50, 100, "spend")?.tone).toBe("good");
    expect(budgetCue(90, 100, "spend")?.tone).toBe("watch");
    expect(budgetCue(100.01, 100, "spend")?.tone).toBe("risk");
  });
  it("treats a fully paid fixed line as on track", () => {
    expect(budgetCue(100, 100, "fixed")?.tone).toBe("good");
  });
  it("has nothing to say without a budget", () => {
    expect(budgetCue(10, 0, "spend")).toBeNull();
  });
});
