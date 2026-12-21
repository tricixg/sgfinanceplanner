// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaxEstimatePanel } from "@/components/tax/TaxEstimatePanel";
import type { EstimateCategory } from "@/lib/tax/estimate";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const months = (n: number) => Array.from({ length: n }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

describe("TaxEstimatePanel", () => {
  it("estimates from taxable categories and saves a taxable tick", async () => {
    const categories: EstimateCategory[] = [
      { id: "sal", name: "Salary", slug: "salary", taxable: true, total: 43_044, months: months(12) },
      { id: "reimb", name: "Reimbursement", slug: "reimbursement", taxable: false, total: 4_000, months: months(3) },
    ];
    const calls: { method: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const body = url.startsWith("/api/tax/estimate?year=2026") ? { configured: true, categories } : { ok: true };
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      })
    );

    await act(async () => {
      root.render(
        <TaxEstimatePanel
          yearOfAssessment={2027}
          dateOfBirth="1996-01-01"
          latest={null}
          exists={false}
          saving={false}
          onSaveDraft={() => {}}
          onClose={() => {}}
        />
      );
    });
    await flush();

    const payable = () => host.querySelector(".tax-payable .val")?.textContent;
    // 43,044 take-home → 53,805 gross; less 1,000 earned income and 10,761 CPF relief.
    expect(host.textContent).toContain("Income in 2026");
    expect(payable()).toBe("$693.08"); // chargeable 42,044 (no donations carried over)

    const reimb = host.querySelector<HTMLInputElement>('input[aria-label="Reimbursement is taxable"]')!;
    await act(async () => reimb.click());
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ categoryId: "reimb", taxable: true });
    expect(payable()).not.toBe("$693.08");
  });
});
