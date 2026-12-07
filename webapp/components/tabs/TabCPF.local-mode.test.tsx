// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppDataProvider } from "@/hooks/useAppData";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { AppSessionProvider } from "@/contexts/AppSessionContext";
import { CpfRoute } from "@/components/app/pages/SimpleDomainRoutes";
import { DomainPage } from "@/components/app/DomainPage";
import { LOCAL_PROFILE_KEY } from "@/lib/app/local-profile";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The chart and the log forms are not under test; keep them out of jsdom.
vi.mock("@/components/ChartBox", () => ({ ChartBox: () => null }));
vi.mock("@/components/cpf/CpfTransactionForm", () => ({ CpfTransactionForm: () => null }));
vi.mock("@/components/cpf/CpfOaHistory", () => ({ CpfOaHistory: () => null }));
vi.mock("@/components/cpf/CpfAssumptions", () => ({ CpfAssumptions: () => null }));

/** What AppDataProvider does with no signed-in user (app/(app)/layout.tsx in local-only mode). */
function SignedOutApp({ children }: { children: React.ReactNode }) {
  const appData = useAppDataProvider(false, ["profile", "cards", "cpfContributions", "cpfTransactions"]);
  return (
    <AppSessionProvider user={null}>
      <AppDataContext.Provider value={appData}>{children}</AppDataContext.Provider>
    </AppSessionProvider>
  );
}

/** Another page reading CPF balances through DomainPage (as BTO planning does). */
function OaProbe() {
  return <DomainPage>{({ state }) => <p id="probe">{`oa=${state.oa} sa=${state.sa} ma=${state.ma}`}</p>}</DomainPage>;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no API in local-only mode"))));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function button(label: string): HTMLButtonElement {
  const el = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`no "${label}" button`);
  return el as HTMLButtonElement;
}

const tiles = () => [...host.querySelectorAll(".stat .val")].slice(0, 4).map((t) => t.textContent);

async function editBalances(values: { oa: string; sa: string; ma: string }) {
  await act(async () => button("Edit").click());
  const inputs = host.querySelectorAll<HTMLInputElement>(".editrow input");
  expect(inputs).toHaveLength(3);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  for (const [i, v] of [values.oa, values.sa, values.ma].entries()) {
    await act(async () => {
      setter.call(inputs[i], v);
      inputs[i]!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => button("Save").click());
}

describe("CPF Outlook without Supabase (local-only mode)", () => {
  it("shows saved balances at once, keeps them across pages, and restores them after a reload", async () => {
    await act(async () => root.render(<SignedOutApp><CpfRoute /></SignedOutApp>));
    expect(tiles()).toEqual(["$0.00", "$0.00", "$0.00", "$0.00"]);

    await editBalances({ oa: "54321", sa: "1000", ma: "2000" });
    expect(host.querySelector(".editrow input")).toBeNull();
    expect(tiles()).toEqual(["$54,321.00", "$1,000.00", "$2,000.00", "$57,321.00"]);

    // Client-side navigation: same provider, another page, then back.
    await act(async () => root.render(<SignedOutApp><OaProbe /></SignedOutApp>));
    expect(host.querySelector("#probe")?.textContent).toBe("oa=54321 sa=1000 ma=2000");
    await act(async () => root.render(<SignedOutApp><CpfRoute /></SignedOutApp>));
    expect(tiles()[0]).toBe("$54,321.00");

    // "Saves to your browser": a full reload (fresh provider) restores them.
    expect(JSON.parse(localStorage.getItem(LOCAL_PROFILE_KEY)!)).toMatchObject({ oa: 54321, sa: 1000, ma: 2000 });
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<SignedOutApp><CpfRoute /></SignedOutApp>));
    expect(tiles()).toEqual(["$54,321.00", "$1,000.00", "$2,000.00", "$57,321.00"]);

    // Nothing tried to reach an API.
    expect(fetch).not.toHaveBeenCalled();
  });

  it("with Supabase configured, a signed-out page shows no data and nothing is kept in the browser", async () => {
    localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify({ oa: 999 }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");

    await act(async () => root.render(<SignedOutApp><OaProbe /></SignedOutApp>));
    expect(host.querySelector("#probe")?.textContent).toBe("oa=0 sa=0 ma=0");
    expect(localStorage.getItem(LOCAL_PROFILE_KEY)).toBe(JSON.stringify({ oa: 999 }));
  });
});
