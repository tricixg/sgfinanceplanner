// @vitest-environment jsdom
import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn() }),
}));

import { AppSidebar } from "@/components/AppSidebar";
import { HiddenPageNotice } from "@/components/app/HiddenPageNotice";
import { NotifyHost } from "@/components/app/NotifyHost";
import { CustomiseAppCard } from "@/components/me/CustomiseAppCard";
import { AppDataContext, type AppDataContextValue } from "@/contexts/app-data-contexts";
import { HiddenPagesProvider } from "@/contexts/HiddenPagesContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let savePrefs: ReturnType<typeof vi.fn<(p: { hiddenPages?: string[] }) => Promise<void>>>;
let setServer: (v: { status: string; hiddenPages?: unknown }) => void;

function FakeAppData({ initial, children }: { initial: { status: string; hiddenPages?: unknown }; children: ReactNode }) {
  const [server, set] = useState(initial);
  useEffect(() => {
    setServer = set;
  }, []);
  const [ensureDomains] = useState(() => vi.fn());
  const [save] = useState(() => async (patch: { hiddenPages?: string[] }) => {
    await savePrefs(patch);
    set({ status: "ready", hiddenPages: patch.hiddenPages });
  });
  const value = {
    state: { prefs: { hiddenPages: server.hiddenPages } },
    domainStatus: { prefs: server.status },
    ensureDomains,
    savePrefs: save,
  } as unknown as AppDataContextValue;
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

async function mount(initial: { status: string; hiddenPages?: unknown }, userId: string | undefined = "u1") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <FakeAppData initial={initial}>
        <HiddenPagesProvider userId={userId}>
          <AppSidebar open={false} onClose={() => {}} />
          <HiddenPageNotice id="poker" />
          <CustomiseAppCard />
          <NotifyHost />
        </HiddenPagesProvider>
      </FakeAppData>
    )
  );
}
const inMenu = (href: string) => host.querySelector(`.sidebar-tab[href="${href}"]`) !== null;
const sw = (id: string) => host.querySelector<HTMLInputElement>(`[aria-labelledby="page-switch-${id}"]`)!;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
const click = (el: HTMLElement) => act(async () => el.click());

beforeEach(() => {
  window.localStorage.clear();
  savePrefs = vi.fn(async () => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("hiding pages", () => {
  it("takes a page out of the menu, saves it, and Undo puts it back", async () => {
    await mount({ status: "ready" });
    expect(inMenu("/poker")).toBe(true);
    await click(sw("poker"));
    expect(inMenu("/poker")).toBe(false);
    expect(savePrefs).toHaveBeenLastCalledWith({ hiddenPages: ["poker"] });
    expect(host.textContent).toContain("Poker tracker hidden from your menu");
    await click(button("Undo"));
    expect(inMenu("/poker")).toBe(true);
    expect(savePrefs).toHaveBeenLastCalledWith({ hiddenPages: [] });
  });

  it("puts the page back and says so when the save fails", async () => {
    await mount({ status: "ready" });
    savePrefs.mockRejectedValueOnce(new Error("Offline"));
    await click(sw("poker"));
    expect(inMenu("/poker")).toBe(true);
    expect(sw("poker").checked).toBe(true);
    expect(host.querySelector(".snackbar--error")?.textContent).toContain("Offline");
  });

  it("sends quick changes one at a time, ending on the newest", async () => {
    await mount({ status: "ready" });
    let release = () => {};
    savePrefs.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    await click(sw("poker"));
    await click(sw("bto"));
    await click(sw("fire"));
    expect(savePrefs).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(savePrefs).toHaveBeenCalledTimes(2);
    expect(savePrefs).toHaveBeenLastCalledWith({ hiddenPages: ["poker", "bto", "fire"] });
    expect(["/poker", "/bto", "/fire"].some(inMenu)).toBe(false);
  });

  it("uses this browser's copy until the account's choices load, then the account's", async () => {
    window.localStorage.setItem("nav:hidden-pages:u1", '["poker"]');
    await mount({ status: "loading" });
    expect(inMenu("/poker")).toBe(false);
    expect(sw("poker").disabled).toBe(true);
    await act(async () => setServer({ status: "ready", hiddenPages: ["bto"] }));
    expect(inMenu("/poker")).toBe(true);
    expect(inMenu("/bto")).toBe(false);
    expect(window.localStorage.getItem("nav:hidden-pages:u1")).toBe('["bto"]');
  });

  it("keeps a hidden page findable, with a way to show it again", async () => {
    await mount({ status: "ready", hiddenPages: ["poker", "bto"] });
    expect(host.textContent).toContain("Poker tracker is hidden from your menu.");
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "poker");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector(".sidebar-tab")?.textContent).toBe("Poker trackerHidden");
    await click(button("Show in menu"));
    expect(savePrefs).toHaveBeenLastCalledWith({ hiddenPages: ["bto"] });
    expect(host.querySelector(".hidden-page-notice")).toBeNull();
  });

  it("shows everything again with Show all", async () => {
    await mount({ status: "ready", hiddenPages: ["poker", "bto"] });
    await click(button("Show all"));
    expect(inMenu("/poker") && inMenu("/bto")).toBe(true);
    expect(button("Show all").disabled).toBe(true);
  });

  it("offers Retry, not switches, when the choices fail to load", async () => {
    await mount({ status: "error" });
    expect(sw("poker").disabled).toBe(true);
    expect(button("Retry")).toBeTruthy();
  });

  it("works without an account, in this browser only", async () => {
    // `mount(…, undefined)` would take the default user, so render the signed-out case via "".
    await mount({ status: "idle" }, "");
    await click(sw("poker"));
    expect(inMenu("/poker")).toBe(false);
    expect(savePrefs).not.toHaveBeenCalled();
  });
});
