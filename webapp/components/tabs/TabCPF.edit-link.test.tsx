// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabCPF } from "@/components/tabs/TabCPF";
import { AppDataContext, type AppDataContextValue } from "@/contexts/app-data-contexts";
import { createEmptyState } from "@/lib/finance/defaults";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/ChartBox", () => ({ ChartBox: () => null }));
vi.mock("@/components/cpf/CpfTransactionForm", () => ({ CpfTransactionForm: () => null }));
vi.mock("@/components/cpf/CpfOaHistory", () => ({ CpfOaHistory: () => null }));
vi.mock("@/components/cpf/CpfAssumptions", () => ({ CpfAssumptions: () => null }));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

const ctx = (saveProfile = vi.fn().mockResolvedValue(undefined)) =>
  ({ configured: true, cpfContributions: [], cpfTransactions: [], saveProfile }) as unknown as AppDataContextValue;

async function renderAt(path: string, value = ctx()) {
  window.history.replaceState(null, "", path);
  await act(async () => {
    root.render(
      <AppDataContext.Provider value={value}>
        <TabCPF state={{ ...createEmptyState(), oa: 1000, sa: 2000, ma: 3000 }} setState={() => {}} />
      </AppDataContext.Provider>
    );
  });
}

const backLinks = () => [...host.querySelectorAll("a")].filter((a) => a.textContent?.includes("FIRE Planner"));

describe("TabCPF opened from another page", () => {
  it("opens the balance editor, keeps the way back, and drops ?edit from the URL", async () => {
    await renderAt("/cpf?edit=balances&from=fire");
    expect(host.querySelectorAll(".editrow input").length).toBe(3);
    expect(backLinks()[0]?.getAttribute("href")).toBe("/fire?view=cpf");
    expect(window.location.search).toBe("?from=fire");
  });

  it("after saving, offers the return link with a confirmation", async () => {
    const saveProfile = vi.fn().mockResolvedValue(undefined);
    await renderAt("/cpf?edit=balances&from=fire", ctx(saveProfile));
    const save = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    await act(async () => save.click());
    expect(saveProfile).toHaveBeenCalledWith({ oa: 1000, sa: 2000, ma: 3000 });
    expect(host.querySelector(".cpf-return-done")?.textContent).toContain("Back to FIRE Planner");
  });

  it("behaves as before when opened normally", async () => {
    await renderAt("/cpf");
    expect(host.querySelector(".editrow input")).toBeNull();
    expect(backLinks()).toHaveLength(0);
  });

  it("ignores an unknown origin", async () => {
    await renderAt("/cpf?edit=balances&from=somewhere");
    expect(host.querySelectorAll(".editrow input").length).toBe(3);
    expect(backLinks()).toHaveLength(0);
  });
});
