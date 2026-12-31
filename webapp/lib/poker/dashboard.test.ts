import { describe, expect, it } from "vitest";
import {
  axisTicks,
  parsePokerStatsFilters,
  pokerStatsFiltersQuery,
  scopePokerSessions,
} from "@/lib/poker/dashboard";
import type { PokerSession } from "@/lib/poker/types";

const parse = (query: string) => parsePokerStatsFilters(new URLSearchParams(query));

describe("poker statistics filters in the URL", () => {
  it("defaults to an unfiltered dashboard with a clean URL", () => {
    const filters = parse("");
    expect(filters.view).toBe("dashboard");
    expect(filters.range.preset).toBe("lifetime");
    expect(pokerStatsFiltersQuery(filters)).toBe("");
  });

  it("round-trips every filter, including awkward location names", () => {
    const query = new URLSearchParams({
      tab: "sessions",
      range: "custom",
      from: "2026-01-01",
      to: "2026-02-01",
      type: "tournament",
      mode: "offline",
      location: "50% Club & Bar",
    }).toString();
    expect(pokerStatsFiltersQuery(parse(query))).toBe(query);
  });

  it("opens links to the old tabs and ignores unknown values", () => {
    expect(parse("tab=locations&location=Club")).toMatchObject({
      view: "dashboard",
      location: "Club",
    });
    expect(parse("tab=trends").view).toBe("dashboard");
    expect(parse("range=nope&type=nope&mode=nope&from=nope")).toEqual(parse(""));
  });
});

describe("scopePokerSessions", () => {
  const row = (id: string, playedAt: string, location: string, isOnline = false) =>
    ({ id, playedAt, location, isOnline, sessionType: "cash_game" }) as PokerSession;
  const rows = [
    row("old", "2025-03-01", "Club"),
    row("club", "2026-06-10", "Club"),
    row("none", "2026-06-11", " "),
    row("web", "2026-06-12", "Site", true),
  ];
  const ids = (list: PokerSession[]) => list.map((s) => s.id);

  it("keeps other locations and older periods available to the cards that need them", () => {
    const scope = scopePokerSessions(
      rows,
      parse("range=ytd&mode=offline&location=Club"),
      new Date("2026-06-15T12:00:00+08:00")
    );
    expect(ids(scope.sessions)).toEqual(["club"]);
    expect(ids(scope.anyLocation)).toEqual(["club", "none"]);
    expect(ids(scope.anyPeriod)).toEqual(["old", "club"]);
  });

  it("can select sessions without a location", () => {
    expect(ids(scopePokerSessions(rows, parse("location=Unknown")).sessions)).toEqual(["none"]);
  });
});

describe("axisTicks", () => {
  it("covers the data with round steps through zero", () => {
    expect(axisTicks([-2300, 4100])).toEqual([-4000, -2000, 0, 2000, 4000, 6000]);
    expect(axisTicks([120, 380])).toEqual([0, 100, 200, 300, 400]);
    expect(axisTicks([-90])).toEqual([-100, -50, 0]);
  });

  it("still gives an axis when everything is zero", () => {
    expect(axisTicks([0]).length).toBeGreaterThan(1);
    expect(axisTicks([])).toContain(0);
  });
});
