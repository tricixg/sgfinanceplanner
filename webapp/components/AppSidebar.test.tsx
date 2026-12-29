// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push }),
}));

import { AppSidebar } from "@/components/AppSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();

function mount(open = false) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<AppSidebar open={open} onClose={onClose} />));
}
const unmount = () => {
  act(() => root.unmount());
  host.remove();
};
const links = () => [...host.querySelectorAll(".sidebar-tab")].map((a) => a.textContent);
const toggle = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>(".sidebar-category-toggle")].find(
    (b) => b.textContent === name
  )!;
function type(value: string) {
  const input = host.querySelector("input")!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});
afterEach(unmount);

describe("AppSidebar", () => {
  it("filters pages and opens the first match on submit", () => {
    mount();
    type("budget");
    expect(links()).toEqual(["Budget"]);
    act(() => host.querySelector("form")!.requestSubmit());
    expect(push).toHaveBeenCalledWith("/budget");
  });

  it("finds pages inside collapsed groups", () => {
    mount();
    act(() => toggle("Planning").click());
    type("budget");
    expect(host.querySelector(".sidebar-group-tabs--collapsed")).toBeNull();
  });

  it("remembers collapsed groups, but opens the one holding the current page", () => {
    mount();
    act(() => toggle("Planning").click());
    act(() => toggle("Overview").click());
    unmount();
    mount();
    expect(toggle("Planning").getAttribute("aria-expanded")).toBe("false");
    expect(toggle("Overview").getAttribute("aria-expanded")).toBe("true");
  });

  it("clears the search on the first Escape and closes the drawer on the next", () => {
    mount(true);
    const input = type("budget");
    const esc = () =>
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    esc();
    expect(input.value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    esc();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
