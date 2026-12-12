// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MessageSquare, History, Pin } from "lucide-react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { applyBotPreference, applyPreferences, readPreferences } from "@/lib/user-preferences-sync";
import { PageOptions } from "./PageOptions";
import { PageHeader } from "./PageHeader";

let person = "pr_ada";
vi.mock("@/state/store", () => ({
  useStore: () => ({ state: { config: { viewer: { principalId: person } } } }),
  api: vi.fn(),
  ApiError: class extends Error {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let host: HTMLElement;
let resize: (width: number) => void;
const run = vi.fn();
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const click = (selector: string) => act(() => button(selector).click());
const shortcuts = () => [...host.querySelectorAll<HTMLElement>("[data-page-shortcut]")].map((el) => el.dataset.pageShortcut);

function render(versions = true) {
  act(() => root.render(createElement(PageHeader, {
    title: "Harbor", fade: false, onClose: vi.fn(), closeAfterActions: true,
    actions: createElement(PageOptions, {
      mode: null, children: null,
      actions: [
        { id: "comments", Icon: MessageSquare, label: "Comments", run },
        versions && { id: "versions", Icon: History, label: "Versions", run },
        { id: "pin-bar", Icon: Pin, label: "Pin", run },
      ],
    }),
  })));
  act(() => resize(900));
}

beforeEach(() => {
  person = "pr_ada";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(36);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(el: Element) {
      if (el.tagName === "HEADER") resize = (width) => this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    disconnect() {}
    unobserve() {}
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  run.mockClear();
});

function customize() {
  click("[data-page-more]");
  click("[data-page-customize]");
  click("[data-page-row=comments] button");
  click("[data-page-row=versions] button");
  const versions = button("[data-page-row=versions] button");
  versions.focus();
  act(() => { versions.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
  expect(document.activeElement).toBe(versions);
  click("[data-page-customize-done]");
  expect(document.activeElement).toBe(button("[data-page-customize]"));
  click("[data-page-more]");
}

it("keeps the same viewer's shortcuts after a bot edits only a phone-sized layout", () => {
  render();
  customize();
  act(() => applyBotPreference("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones: { composerBar: { hidden: ["usage"] } } })));
  expect(shortcuts()).toEqual(["versions", "comments"]);
  person = "pr_bea";
  render();
  expect(shortcuts()).toEqual([]);
});

it("starts with Options and Close, restores the person's ordered choices and excludes a different viewer", () => {
  render();
  expect([...host.querySelectorAll("button")]).toEqual([button("[data-page-more]"), button("[data-page-close]")]);
  customize();
  expect(run).not.toHaveBeenCalled();
  expect(shortcuts()).toEqual(["versions", "comments"]);
  const saved = readPreferences(localStorage);
  act(() => root.unmount());
  resetUiLayoutStoreForTests();
  applyPreferences(localStorage, saved);
  root = createRoot(host);
  render();
  expect(shortcuts()).toEqual(["versions", "comments"]);
  person = "pr_bea";
  render();
  expect(shortcuts()).toEqual([]);
  person = "pr_ada";
  render(false);
  expect(shortcuts()).toEqual(["comments"]);
  render();
  expect(shortcuts()).toEqual(["versions", "comments"]);
});

it("leaves all actions in Options when shortcuts overflow and restores them on resize", () => {
  render();
  customize();
  act(() => resize(180));
  expect(shortcuts()).toEqual([]);
  click("[data-page-more]");
  for (const name of ["comments", "versions", "pin-bar"]) expect(button(`[role=menu] [data-page-${name}]`)).toBeTruthy();
  click("[data-page-comments]");
  expect(run).toHaveBeenCalledOnce();
  act(() => resize(900));
  expect(shortcuts()).toEqual(["versions", "comments"]);
  click("[data-page-shortcut=comments]");
  expect(run).toHaveBeenCalledTimes(2);
});
