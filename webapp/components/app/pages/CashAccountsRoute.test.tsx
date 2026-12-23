// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsContext } from "@/contexts/app-data-contexts";
import { createEmptyState } from "@/lib/finance/defaults";

const h = vi.hoisted(() => {
  let loading = true;
  let accountsConfigured = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  return {
    reload: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    getLoading: () => loading,
    getConfigured: () => accountsConfigured,
    setLoading: (v: boolean) => ((loading = v), notify()),
    setConfigured: (v: boolean) => ((accountsConfigured = v), notify()),
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
  };
});

vi.mock("@/contexts/AppSessionContext", () => ({ useAppSession: () => ({ id: "u1" }) }));
vi.mock("@/hooks/useAppData", () => ({
  useAppData: () => {
    const loading = useSyncExternalStore(h.subscribe, h.getLoading);
    return {
      state: createEmptyState(),
      setState: () => {},
      loading,
      snapshotsLoading: false,
      cardsApi: {},
      localMode: false,
      netWorthHistory: [],
      appendNetWorthSnapshot: async () => {},
    };
  },
}));
vi.mock("@/hooks/usePageSavings", () => ({
  usePageSavings: () => ({
    savingsTotals: null,
    savingsApi: { configured: false },
    fundsApi: { configured: false },
    accountsApi: { configured: h.getConfigured(), loading: false, reload: h.reload },
  }),
}));
vi.mock("@/hooks/useCardStatements", () => ({
  useCardStatements: () => ({
    bundle: { configured: false, openCycles: [] },
    loading: false,
    loadError: null,
    reload: async () => {},
  }),
}));
vi.mock("@/components/tabs/TabCashAccounts", () => ({ TabCashAccounts: () => null }));
vi.mock("@/components/app/DomainLoadErrorBanners", () => ({ DomainLoadErrorBanners: () => null }));

import { CashAccountsRoute } from "./CashAccountsRoute";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness() {
  const configured = useSyncExternalStore(h.subscribe, h.getConfigured);
  return (
    <AccountsContext.Provider value={{ configured } as never}>
      <CashAccountsRoute />
    </AccountsContext.Provider>
  );
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  h.reload = vi.fn(async () => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("Cash page accounts refresh (PERF-07)", () => {
  it("doesn't fetch the accounts a second time on a first visit", async () => {
    h.setConfigured(false);
    h.setLoading(true);
    await act(async () => root.render(<Harness />));
    // The provider's route-entry load of the accounts lands before the core data does.
    await act(async () => h.setConfigured(true));
    await act(async () => h.setLoading(false));
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("refreshes once when the accounts were loaded by an earlier page", async () => {
    h.setConfigured(true);
    h.setLoading(true);
    await act(async () => root.render(<Harness />));
    await act(async () => h.setLoading(false));
    expect(h.reload).toHaveBeenCalledTimes(1);
  });
});
