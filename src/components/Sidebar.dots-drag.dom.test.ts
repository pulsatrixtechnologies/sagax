// @vitest-environment happy-dom
// Dots folds the teams inside one block of the sidebar. In Customize, a block
// dropped on a team lands beside that whole group; a team stays among teams.
import { drag } from "./ui-customize/customize-driver.fixture";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AppSidebar } = await import("./AppSidebar");
const { UiCustomizeChrome, UiCustomizeProvider, useUiCustomize } = await import("./ui-customize");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
setLocale("en");

const bot = (id: string, section: string) => ({
  id, threadId: `t-${id}`, name: id, title: "", description: "", color: "green", notifications: true, unread: false, section,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
}) as unknown as Bot;
let root: Root;
let host: HTMLDivElement;
let customize: ReturnType<typeof useUiCustomize>;
const Probe = () => { customize = useUiCustomize(); return null; };

beforeEach(async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  localStorage.clear();
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("dots");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const state = { ...initialState, hydrated: true, selectedId: "atlas", bots: [bot("atlas", "Ops"), bot("pixel", "Studio")], groups: [], sections: ["Ops", "Studio"] };
  await act(async () => {
    root.render(createElement(BotEditorStore, { value: { state, dispatch: () => {} } as never, children: createElement(UiCustomizeProvider, null, createElement(Probe),
      createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} }), createElement(UiCustomizeChrome)) }));
  });
  await act(async () => { customize.begin(); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

const drawn = () => [...host.querySelectorAll("[data-ui-movable]")].map(node => node.getAttribute("data-ui-movable")!)
  .filter(id => ["pinnedTiles", "dots-roster", "section:Ops", "section:Studio"].includes(id));

it("drops a block on a team beside the group, and a team on a team among the teams", () => {
  expect(drawn()).toEqual(["pinnedTiles", "dots-roster", "section:Ops", "section:Studio"]);
  drag("pinnedTiles", "section:Ops");
  expect(drawn()).toEqual(["dots-roster", "section:Ops", "section:Studio", "pinnedTiles"]);
  drag("pinnedTiles", "section:Studio");
  expect(drawn()).toEqual(["pinnedTiles", "dots-roster", "section:Ops", "section:Studio"]);
  drag("section:Studio", "section:Ops");
  expect(drawn()).toEqual(["pinnedTiles", "dots-roster", "section:Studio", "section:Ops"]);
});
