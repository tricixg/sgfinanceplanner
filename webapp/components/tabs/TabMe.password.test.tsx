// @vitest-environment jsdom
/** A new password is typed twice; it can't be saved until both entries match. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TabMe } from "@/components/tabs/TabMe";
import { EMPTY_STATE } from "@/lib/finance/defaults";

vi.mock("@/components/PartnerCard", () => ({ PartnerCard: () => null }));
vi.mock("@/components/integrations/ApplePayCard", () => ({ ApplePayCard: () => null }));
vi.mock("@/components/integrations/TelegramLinkCard", () => ({ TelegramLinkCard: () => null }));
vi.mock("@/components/me/CustomiseAppCard", () => ({ CustomiseAppCard: () => null }));
vi.mock("@/components/income/IncomeSourcesCard", () => ({ IncomeSourcesCard: () => null }));

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn(async () => Response.json({ ok: true }));

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const type = (index: number, value: string) =>
  act(() => {
    const input = host.querySelectorAll<HTMLInputElement>('input[type="password"]')[index]!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

it.each([
  { hasPassword: false, open: "Set up", save: "Create password" },
  { hasPassword: true, open: "Change", save: "Change password" },
])("$save stays disabled until both entries match", async ({ hasPassword, open, save }) => {
  act(() =>
    root.render(
      <TabMe
        state={EMPTY_STATE}
        setState={() => {}}
        onSaveNow={() => {}}
        saveMsg=""
        userEmail="me@example.com"
        hasPassword={hasPassword}
      />
    )
  );
  act(() => button(open).click());
  expect(button(save).disabled).toBe(true);

  type(0, "correct horse");
  expect(button(save).disabled).toBe(true);
  expect(host.textContent).not.toContain("Passwords do not match.");

  type(1, "correct hors");
  expect(button(save).disabled).toBe(true);
  expect(host.textContent).toContain("Passwords do not match.");

  type(1, "correct horse");
  expect(button(save).disabled).toBe(false);
  expect(host.textContent).not.toContain("Passwords do not match.");

  // Matching but too short is still refused, with the reason shown.
  type(0, "short");
  type(1, "short");
  expect(button(save).disabled).toBe(true);
  expect(host.textContent).toContain("at least 8 characters");

  type(0, "correct horse");
  type(1, "correct horse");
  await act(async () => button(save).click());
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/auth/password",
    expect.objectContaining({ body: JSON.stringify({ password: "correct horse" }) })
  );
});
