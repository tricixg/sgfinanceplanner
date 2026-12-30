// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReimbursementSection } from "@/components/transactions/ReimbursementSection";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let saved: number[];
let failPost: "refused" | "saved-but-timed-out" | null;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  saved = [];
  failPost = null;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (init?.method === "POST") {
        if (failPost !== "refused") saved.push(JSON.parse(String(init.body)).amount);
        return failPost ? json({ error: "It failed" }, 500) : json({});
      }
      return json({
        items: saved.map((amount, i) => ({
          id: `r${i}`, recordType: "savings", amount, occurredAt: "2026-12-01T04:00:00.000Z",
          accountName: "DBS", category: "Reimbursement", note: "", benefitName: null, appliedToStatement: false,
        })),
      });
    })
  );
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
const field = () => host.querySelector<HTMLInputElement>(".decimal-input");
const button = () => host.querySelector<HTMLButtonElement>(".reimb-submit")!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = async () => {
  await act(async () => button().click());
  await flush();
};
const render = async (onRecorded = () => {}) => {
  await act(async () =>
    root.render(
      <ReimbursementSection
        recordType="expense" id="e1" amount={80} initialReimbursed={0} accounts={[]}
        busy={false} onBusyChange={() => {}} onRecorded={onRecorded}
      />
    )
  );
  await flush();
};

describe("ReimbursementSection", () => {
  it("drops the amount to what is left, then hides the form and keeps the history", async () => {
    const onRecorded = vi.fn();
    await render(onRecorded);
    expect(field()!.value).toBe("80.00");

    await type("30");
    await submit();
    expect(field()!.value).toBe("50.00");
    expect(host.textContent).toContain("Partly reimbursed");
    expect(host.querySelectorAll(".reimb-history li")).toHaveLength(1);

    await submit();
    expect(saved).toEqual([30, 50]);
    expect(onRecorded).toHaveBeenCalledTimes(2);
    expect(field()).toBeNull();
    expect(button()).toBeNull();
    expect(host.textContent).toContain("Fully reimbursed");
    expect(host.querySelectorAll(".reimb-history li")).toHaveLength(2);
  });

  it("blocks an amount above what is left", async () => {
    saved = [30];
    await render();
    await type("50.01");
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain("Only $50.00 is left to reimburse");
    await type("50");
    expect(button().disabled).toBe(false);
  });

  it("keeps the typed amount when refused, and shows what is really left when it had been saved", async () => {
    await render();
    failPost = "refused";
    await type("30");
    await submit();
    expect(host.textContent).toContain("It failed");
    expect(field()!.value).toBe("30");

    failPost = "saved-but-timed-out";
    await type("80");
    await submit();
    expect(field()).toBeNull();
    expect(host.textContent).toContain("Fully reimbursed");
  });
});
