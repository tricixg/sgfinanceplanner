import { describe, expect, it } from "vitest";
import { moveBenefit, withListOrder } from "@/lib/benefits/order";
import type { BenefitInput } from "@/lib/benefits/types";

function row(name: string, hidden = false, sortOrder = 0): BenefitInput {
  return {
    name,
    hidden,
    sortOrder,
    limitAmount: null,
    cycleMonths: null,
    cycleAnchorDate: "2026-01-01",
  };
}
const names = (rows: BenefitInput[]) => rows.map((r) => r.name).join("");

describe("moveBenefit", () => {
  it("swaps with the neighbour in either direction", () => {
    const rows = [row("a"), row("b"), row("c")];
    expect(names(moveBenefit(rows, 1, -1))).toBe("bac");
    expect(names(moveBenefit(rows, 1, 1))).toBe("acb");
    expect(names(rows)).toBe("abc");
  });

  it("skips archived rows, leaving them in place", () => {
    const rows = [row("a"), row("X", true), row("b")];
    expect(names(moveBenefit(rows, 2, -1))).toBe("bXa");
  });

  it("does nothing at the ends, including when only archived rows are beyond", () => {
    const rows = [row("X", true), row("a"), row("b")];
    expect(moveBenefit(rows, 1, -1)).toBe(rows);
    expect(moveBenefit(rows, 2, 1)).toBe(rows);
  });
});

describe("withListOrder", () => {
  it("replaces stale or duplicate positions with list positions", () => {
    const out = withListOrder([row("a", false, 2), row("b", true, 2), row("c", false, 0)]);
    expect(out.map((r) => r.sortOrder)).toEqual([0, 1, 2]);
    expect(out[1].hidden).toBe(true);
  });
});
