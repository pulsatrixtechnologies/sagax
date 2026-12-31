// @vitest-environment happy-dom
// Dropping an element in Customize when a block of the zone holds others: the
// inner list takes what is its own, and leaves the rest to the block around it.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import type { ZoneId } from "@/lib/ui-layout/types";
import { ConfirmProvider } from "../ConfirmProvider";
import { MemoryBlocks, MemoryRows } from "../bot-settings/MemoryChoice";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "./UiCustomizeMode";
import { UiMovable } from "./UiMovable";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let api: UiCustomizeApi;
function Probe() {
  api = useUiCustomize();
  return null;
}
let host: HTMLDivElement;
let root: Root;
const mount = (children: ReturnType<typeof h>) => {
  act(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null, h(Probe), children))));
  act(() => api.begin());
};

/** One real drag: the events a browser sends, in its order. */
function drag(from: string, to: string) {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => void data.set(type, value), getData: (type: string) => data.get(type) ?? "", effectAllowed: "", dropEffect: "" };
  const fire = (type: string, id: string) => act(() => {
    host.querySelector(`[data-ui-movable="${id}"]`)!.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer }));
  });
  fire("dragstart", from);
  fire("dragover", to);
  fire("drop", to);
  fire("dragend", from);
}
const order = (zoneId: ZoneId, prefix = "") => api.draft.zones[zoneId].order.filter(id => id.startsWith(prefix));
/** What the screen shows, in its order. */
const drawn = () => [...host.querySelectorAll("[data-ui-movable]")].map(node => node.getAttribute("data-ui-movable"));

beforeEach(() => {
  setLocale("en");
  resetUiLayoutStoreForTests();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a drop on an element inside a block", () => {
  const memory = () => mount(h(MemoryBlocks, {
    toggle: h("p", null, "Switch"),
    choice: h(MemoryRows, { botName: "Ada", choice: { name: "Notes", external: false, failed: false }, busy: false, choose: () => {}, link: () => {} }),
    team: h("p", null, "Team"),
  }));

  it("moves a block dropped on a row of another block beside that block", () => {
    memory();
    expect(drawn()).toEqual(["memory:toggle", "memory:choice", "memory:builtin", "memory:external", "memory:team"]);
    drag("memory:team", "memory:builtin");
    expect(drawn()).toEqual(["memory:toggle", "memory:team", "memory:choice", "memory:builtin", "memory:external"]);
  });

  it("moves only the row when it is dropped on a row of its own list", () => {
    memory();
    drag("memory:external", "memory:builtin");
    expect(drawn()).toEqual(["memory:toggle", "memory:choice", "memory:external", "memory:builtin", "memory:team"]);
  });

  it("keeps the order when a row is dropped on itself", () => {
    memory();
    const before = order("botPage");
    drag("memory:external", "memory:external");
    expect(order("botPage")).toEqual(before);
  });

  it("still reorders the zone between two lists that stand side by side", () => {
    mount(h("div", null,
      h(UiMovable, { zoneId: "library", id: "search", list: ["search"], children: "Search" }),
      h(UiMovable, { zoneId: "library", id: "chats", list: ["chats"], children: "Chats" })));
    drag("chats", "search");
    expect(order("library")[0]).toBe("chats");
  });
});
