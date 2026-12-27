// @vitest-environment happy-dom
// The Claude layout's library in Customize (#10941, M-20261220-058): each tool
// and each tab moves and hides, "Make something new" hides.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppState, Bot } from "@/state/store";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { LibraryHead, LibraryMakeNew, libraryTab, useLibraryTabs } = await import("./LibraryView");
const { BotEditorStore, initialState } = await import("@/state/store");
const { defaultUiLayout, getUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
const { hideInZone, moveInZone } = await import("@/lib/ui-layout/draft");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = { id: "nova", threadId: "one", name: "Nova", messages: [], tasks: [], modelSelection: { instanceId: "test", model: "m" } } as unknown as Bot;
let host: HTMLDivElement;
let root: Root;
let shown = "";
function Page() {
  shown = useLibraryTabs().tab;
  return createElement("div", null, createElement(LibraryHead, { query: "", onQuery: () => {}, dragProps: {} }), createElement(LibraryMakeNew));
}
const all = (selector: string, name: string) => [...host.querySelectorAll(selector)].map((node) => node.getAttribute(name));

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const state = { ...initialState, bots: [bot], selectedId: "nova" } as AppState;
  await act(async () => { root.render(createElement(BotEditorStore, { value: { state, dispatch: () => {} } as never, children: createElement(Page) })); });
});
afterEach(() => {
  act(() => { setUiLayout(defaultUiLayout()); libraryTab.set("pages"); });
  act(() => root.unmount());
  host.remove();
});

it("draws the first tool beside the title and the others at the end of the tabs, in the person's order", () => {
  expect(all("[data-library-first] [data-library-tool]", "data-library-tool")).toEqual(["search"]);
  expect(all("[data-library-rest] [data-library-tool]", "data-library-tool")).toEqual(["view", "create"]);
  act(() => setUiLayout(moveInZone(getUiLayout(), "library", "create", 0)));
  expect(all("[data-library-first] [data-library-tool]", "data-library-tool")).toEqual(["create"]);
  expect(all("[data-library-rest] [data-library-tool]", "data-library-tool")).toEqual(["search", "view"]);
});

it("hides each tool, and what can be made", () => {
  act(() => setUiLayout(["search", "view", "create", "make"].reduce((layout, id) => hideInZone(layout, "library", id), getUiLayout())));
  expect(host.querySelector("[data-library-tool]")).toBeNull();
  expect(host.querySelector("[data-library-make]")).toBeNull();
  expect(all("[data-library-tab]", "data-library-tab")).toEqual(["recents", "pages", "chats", "scheduled"]);
});

it("moves the tabs, and leaves a hidden one for the first tab shown", () => {
  act(() => setUiLayout(moveInZone(getUiLayout(), "library", "scheduled", 0)));
  expect(all("[data-library-tab]", "data-library-tab")[0]).toBe("scheduled");
  expect(shown).toBe("pages");
  act(() => setUiLayout(hideInZone(getUiLayout(), "library", "pages")));
  expect(all("[data-library-tab]", "data-library-tab")).toEqual(["scheduled", "recents", "chats"]);
  expect(shown).toBe("scheduled");
  // the list and grid switch goes with the pages
  expect(host.querySelector("[data-library-tool='view']")).toBeNull();
});
