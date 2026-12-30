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
          latest={null} defaultBudgetCategory=""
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

  it("loads payslip income, stops scaling salary up, and saves edited lines", async () => {
    const categories: EstimateCategory[] = [
      { id: "sal", name: "Salary", slug: "salary", taxable: true, total: 8 * 3_636, months: months(12).slice(4) },
    ];
    const extras = [{ label: "Salary Jan–Apr (payslips)", gross: 18_180, employeeCpf: 3_636 }];
    const calls: { method: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const body =
          init?.method === "PUT"
            ? { ok: true, extras: (JSON.parse(String(init.body)) as { extras: unknown }).extras }
            : { configured: true, categories, extras };
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      })
    );

    await act(async () => {
      root.render(
        <TaxEstimatePanel
          yearOfAssessment={2027}
          dateOfBirth="2002-05-03"
          latest={null} defaultBudgetCategory=""
          exists={false}
          saving={false}
          onSaveDraft={() => {}}
          onClose={() => {}}
        />
      );
    });
    await flush();

    // 36,360 (8 × 3,636 grossed up) + 18,180 = 54,540; less 1,000 and 10,908 CPF = 42,632.
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Scale Salary up to a full year"]')!.checked).toBe(false);
    expect(host.querySelector(".tax-payable .val")?.textContent).toBe("$734.24");
    expect(host.textContent).not.toContain("Save income lines");
    const extraRow = host.querySelector(".tax-estimate-table tr.tax-extra-income");
    expect(extraRow?.textContent).toContain("Salary Jan–Apr (payslips)");
    expect(extraRow?.textContent).toContain("$18,180.00");

    const label = host.querySelector<HTMLInputElement>('input[aria-label="Income description"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(label, "Jan–Apr");
      label.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save income lines")!;
    await act(async () => save.click());
    await flush();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      year: 2026,
      extras: [{ label: "Jan–Apr", gross: 18_180, employeeCpf: 3_636 }],
    });
    expect(host.textContent).not.toContain("Save income lines");
  });

  it("tries out an SRS contribution and only changes the estimate once added", async () => {
    const extras = [{ label: "Pay", gross: 53_000, employeeCpf: 10_000 }];
    const categories: EstimateCategory[] = [
      { id: "sal", name: "Salary", slug: "salary", taxable: true, total: 0, months: [] },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ configured: true, categories, extras }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
    );
    await act(async () => {
      root.render(
        <TaxEstimatePanel
          yearOfAssessment={2027}
          latest={null} defaultBudgetCategory=""
          exists={false}
          saving={false}
          onSaveDraft={() => {}}
          onClose={() => {}}
        />
      );
    });
    await flush();

    const slider = () => host.querySelector<HTMLInputElement>('input[aria-label="SRS slider"]')!;
    const result = () => host.querySelector(".tax-saver-result")!.textContent;
    const payable = () => host.querySelector(".tax-payable .val")?.textContent;
    expect(slider().max).toBe("15300");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider(), "5000");
      slider().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(result()).toContain("$245.00");
    expect(payable()).toBe("$690.00");

    const add = [...host.querySelectorAll("button")].find((b) => b.textContent === "Add to deductions")!;
    await act(async () => add.click());
    expect(payable()).toBe("$445.00");
    expect(slider().max).toBe("10300");
    expect(slider().value).toBe("0");
  });
});
