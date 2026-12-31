// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PokerGame, PokerSession } from "@/lib/poker/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Next keeps useSearchParams in step with history.replaceState; stand in for that here.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSearchParams: () => {
      const search = useSyncExternalStore(
        (notify) => {
          window.addEventListener("test:url", notify);
          return () => window.removeEventListener("test:url", notify);
        },
        () => window.location.search
      );
      return new URLSearchParams(search);
    },
  };
});

import { PokerStatsPage } from "@/components/poker/PokerStatsPage";

const game = (id: string, smallBlind: number, bigBlind: number): PokerGame => ({
  id,
  userId: "u",
  name: "",
  smallBlind,
  bigBlind,
  ante: null,
  createdAt: "",
});
const low = game("low", 1, 2);
const high = game("high", 2, 5);

const session = (id: string, location: string, g: PokerGame, cashOut: number) =>
  ({
    id,
    location,
    game: g,
    gameId: g.id,
    cashOut,
    buyIn: 100,
    sessionType: "cash_game",
    playedAt: `2026-05-0${id}`,
    isOnline: false,
    hours: 2,
    currency: "SGD",
    fxRateToSgd: 1,
    rebuyAmount: 0,
    bountyAmount: 0,
    note: "",
  }) as PokerSession;

const sessions = [
  session("3", "Club", high, 250),
  session("2", "Club", low, 80),
  session("1", "Home", low, 130),
];

let host: HTMLDivElement;
let root: Root;
const replaceState = window.history.replaceState.bind(window.history);

async function open(url: string, fetchImpl: typeof fetch) {
  replaceState(null, "", url);
  vi.stubGlobal("fetch", vi.fn(fetchImpl));
  await act(async () => root.render(<PokerStatsPage enabled />));
}
const ok: typeof fetch = async () => Response.json({ stats: { sessions } });

beforeEach(() => {
  vi.spyOn(window.history, "replaceState").mockImplementation((...args) => {
    replaceState(...args);
    window.dispatchEvent(new Event("test:url"));
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const net = () => host.querySelector(".poker-kpi--main .poker-kpi-value")?.textContent;
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text))!;
const click = (text: string) => act(async () => button(text).click());
const cards = () => host.querySelectorAll(".poker-session-card").length;
const choose = (index: number, value: string) =>
  act(async () => {
    const select = host.querySelectorAll("select")[index]!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

describe("PokerStatsPage", () => {
  it("filters the whole dashboard by a picked location, and clears it again", async () => {
    await open("/poker/stats", ok);
    expect(net()).toBe("+$160");
    await click("Club");
    expect(net()).toBe("+$130");
    expect(window.location.search).toBe("?location=Club");
    await click("Reset filters");
    expect(net()).toBe("+$160");
    expect(window.location.search).toBe("");
  });

  it("filters sessions with the location and stakes dropdowns", async () => {
    await open("/poker/stats?tab=sessions", ok);
    expect(cards()).toBe(3);
    await choose(0, "Club");
    expect(cards()).toBe(2);
    await choose(1, "low");
    expect(cards()).toBe(1);
    // Home has no 2/5 games; a stake that no longer applies must not hide everything.
    await choose(1, "high");
    await choose(0, "Home");
    expect(cards()).toBe(1);
  });

  it("offers a retry when loading fails", async () => {
    await open("/poker/stats", async () => Response.json({ error: "Nope" }, { status: 500 }));
    expect(host.textContent).toContain("Nope");
    vi.stubGlobal("fetch", vi.fn(ok));
    await click("Try again");
    expect(net()).toBe("+$160");
  });
});
