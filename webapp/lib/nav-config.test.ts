import { describe, expect, it } from "vitest";
import { NAV_GROUPS, searchNav } from "@/lib/nav-config";

const labels = (q: string) => searchNav(q).flatMap((g) => g.tabs.map((t) => t.label));

describe("searchNav", () => {
  it("returns every group for a blank query", () => {
    expect(searchNav("  ")).toBe(NAV_GROUPS);
  });
  it("matches page names, ignoring case", () => {
    expect(labels("bUdG")).toEqual(["Budget"]);
  });
  it("falls back to summaries when no name matches", () => {
    expect(labels("medisave")).toEqual(["CPF Outlook"]);
  });
  it("returns nothing for no match", () => {
    expect(searchNav("zzzz")).toEqual([]);
  });
});
