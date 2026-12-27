// @vitest-environment happy-dom
// At phone width a row of tabs stays on one line and scrolls: its last tab
// neither leaves the card nor drops alone to a second line, and the chosen one
// is in view (#10221). The email of the account ends on an ellipsis.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PageSegment } from "./content-page";
import { PillTabs } from "./PillTabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
// a row 200 wide holding four tabs of 100, laid out from its scroll
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const isRow = (node: Element) => node.matches('[role="group"], [role="tablist"]');
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return isRow(this) ? 200 : 100; });
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) { return isRow(this) ? 400 : 100; });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (isRow(this)) return new DOMRect(0, 0, 200, 24);
    const row = this.closest<HTMLElement>('[role="group"], [role="tablist"]')!;
    return new DOMRect([...row.querySelectorAll("button")].indexOf(this as HTMLButtonElement) * 100 - row.scrollLeft, 0, 100, 24);
  });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const ids = ["a", "b", "c", "d"] as const;
const segment = (value: string) => createElement(PageSegment<string>, { compact: true, label: "By", value, options: ids.map((id) => ({ value: id, label: id })), onChange: () => {} });
const pills = (tab: (typeof ids)[number], oneLine: boolean) => createElement(PillTabs<(typeof ids)[number]>, { tabs: ids, tab, onTab: () => {}, ariaLabel: "By", idPrefix: "x", label: (id) => id, oneLine });

it("scrolls a compact segment to the chosen tab, clear of the fading edge", () => {
  act(() => root.render(segment("a")));
  const row = host.querySelector<HTMLElement>('[role="group"]')!;
  expect(row.classList.contains("tab-row")).toBe(true);
  expect(row.classList.contains("shrink-0")).toBe(false);
  expect(row.scrollLeft).toBe(0);
  act(() => root.render(segment("c")));
  expect(row.scrollLeft).toBe(124);
  act(() => root.render(segment("b")));
  expect(row.scrollLeft).toBe(76);
});

// Tab moves focus without choosing, and a browser leaves a tab it already shows in part where it is
it("scrolls a compact segment to the tab the keyboard reaches", () => {
  act(() => root.render(segment("a")));
  const row = host.querySelector<HTMLElement>('[role="group"]')!;
  act(() => row.querySelectorAll("button")[2]!.focus());
  expect(row.scrollLeft).toBe(124);
});

it("keeps pill tabs on one line where asked, and wrapping elsewhere", () => {
  act(() => root.render(pills("d", true)));
  const row = host.querySelector<HTMLElement>('[role="tablist"]')!;
  expect(row.classList.contains("flex-wrap")).toBe(false);
  expect(row.scrollLeft).toBe(224);
  act(() => root.render(pills("d", false)));
  expect(row.classList.contains("flex-wrap")).toBe(true);
  expect(row.classList.contains("tab-row")).toBe(false);
});

it("asks for one line on the bot profile, and an ellipsis on the email field", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  expect(source("./bot-profile/BotProfilePage.tsx-parts/BotProfileTabs.tsx")).toContain("oneLine={!uiCustomize.active}");
  expect(source("./settings/AccountCard.tsx")).toMatch(/type="email"[^>]*text-ellipsis|type="email".*text-ellipsis/);
});

// each of these undone leaves the row cut or the label broken at phone width
it("lets the usage tabs shrink inside their card, and keeps each voice test button whole", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  expect(source("./UsageSection.tsx")).toMatch(/data-usage-segments=\{active\} className=\{cn\(\s*"min-w-0 max-w-full"/);
  expect(source("./settings/VoiceProviderSettings.tsx")).toContain('cn(PILL, "shrink-0 gap-1.5 whitespace-nowrap disabled:cursor-not-allowed")');
  expect(source("./VoiceSettings.tsx")).toContain("`${PILL} shrink-0 gap-1.5 whitespace-nowrap`");
});
