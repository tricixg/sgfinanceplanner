import { describe, expect, it } from "vitest";
import { NAV_GROUPS } from "@/lib/nav-config";
import { OPTIONAL_PAGE_COUNT, OPTIONAL_PAGE_GROUPS, normalizeHiddenPages, splitHiddenPages } from "./hidden-pages";

describe("hidden pages", () => {
  it("keeps only optional pages, once each", () => {
    expect(normalizeHiddenPages(["poker", "budget", "me", "poker", 3, "toString", "gone"])).toEqual(["poker"]);
    expect(normalizeHiddenPages(undefined)).toEqual([]);
    expect(normalizeHiddenPages({ poker: true })).toEqual([]);
  });
  it("offers a switch for every optional page", () => {
    expect(OPTIONAL_PAGE_GROUPS.flatMap((g) => g.tabs)).toHaveLength(OPTIONAL_PAGE_COUNT);
  });
  it("splits the menu, dropping groups left empty", () => {
    const { shown, hiddenTabs } = splitHiddenPages(NAV_GROUPS, ["bto", "poker"]);
    expect(hiddenTabs.map((t) => t.id)).toEqual(["bto", "poker"]);
    expect(shown.flatMap((g) => g.tabs)).toHaveLength(NAV_GROUPS.flatMap((g) => g.tabs).length - 2);
    const poker = NAV_GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter((t) => t.id === "poker") }));
    expect(splitHiddenPages(poker, ["poker"]).shown).toEqual([]);
  });
});
