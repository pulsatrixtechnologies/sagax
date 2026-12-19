// @vitest-environment happy-dom
// #8697: Alt+Up and Alt+Down change bot in the grok layout,
// so a sidebar section's heading, a room's row and a call's Mute button give
// the keys up there (the section's menu, a drag and the buttons still do the
// job). Every other layout keeps them.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice } from "@/lib/interface-layout";
import type { Action, Group } from "@/state/store";

const fixture = vi.hoisted(() => ({ liveKey: null as null | ReturnType<typeof import("vitest")["vi"]["fn"]> }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({})),
}));
vi.mock("@/lib/live-call-media", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/live-call-media")>();
  fixture.liveKey = vi.fn(() => true);
  return { ...real, handleLiveCallKey: fixture.liveKey, onServerCall: () => () => {}, onLiveStreamConnected: () => () => {} };
});

const { SidebarSectionHeader } = await import("./SidebarSectionHeader");
const { useSidebarRoomDrag } = await import("./SidebarRoomDrag");
const { LiveCallHost } = await import("./LiveCallHost");
const { StoreProvider } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

async function altArrow(target: Element, key: "ArrowUp" | "ArrowDown") {
  const event = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}

const rooms = [{ id: "g1", name: "One" }, { id: "g2", name: "Two" }] as Group[];
function Rooms({ dispatch }: { dispatch: Dispatch<Action> }) {
  const drag = useSidebarRoomDrag({ dispatch, announce: () => {}, enabled: true, groups: rooms });
  return createElement("div", null, drag.list(rooms).map((room) =>
    drag.wrap(room.id, createElement("button", { type: "button", "data-sidebar-group-row": room.id }, room.name))));
}

describe.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok"))("Alt+Up and Alt+Down in the %s layout", (layout) => {
  beforeEach(() => { interfaceLayoutChoice.set(layout); });

  it("move a section from its heading, and the heading says so", async () => {
    const onMove = vi.fn();
    await act(async () => { root.render(createElement(SidebarSectionHeader, { name: "Work", collapsed: false, onToggle: () => {}, reorderable: true, dragging: false, onMove })); });
    const heading = container.querySelector("button")!;
    expect(heading.getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown");
    expect(await altArrow(heading, "ArrowUp")).toBe(true);
    expect(await altArrow(heading, "ArrowDown")).toBe(true);
    expect(onMove.mock.calls).toEqual([[-1], [1]]);
  });

  it("move a room from its row", async () => {
    const dispatch = vi.fn();
    await act(async () => { root.render(createElement(Rooms, { dispatch })); });
    expect(await altArrow(container.querySelector('[data-sidebar-group-row="g1"]')!, "ArrowDown")).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "groupsOrdered", groupIds: ["g2", "g1"] });
  });

  it("keeps Cmd+Shift+M for the call's Mute", async () => {
    await act(async () => { root.render(createElement(StoreProvider, null, createElement(LiveCallHost))); });
    const event = new KeyboardEvent("keydown", { key: "M", metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(event); });
    expect(fixture.liveKey).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("Alt+Up and Alt+Down in the grok layout", () => {
  beforeEach(() => { interfaceLayoutChoice.set("grok"); });

  it("leave a section's heading alone, which no longer announces them", async () => {
    const onMove = vi.fn();
    await act(async () => { root.render(createElement(SidebarSectionHeader, { name: "Work", collapsed: false, onToggle: () => {}, reorderable: true, dragging: false, onMove })); });
    const heading = container.querySelector("button")!;
    expect(heading.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(await altArrow(heading, "ArrowUp")).toBe(false);
    expect(await altArrow(heading, "ArrowDown")).toBe(false);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("leave a room's row alone", async () => {
    const dispatch = vi.fn();
    await act(async () => { root.render(createElement(Rooms, { dispatch })); });
    expect(await altArrow(container.querySelector('[data-sidebar-group-row="g1"]')!, "ArrowDown")).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("leaves Cmd+Shift+M to Connections, and keeps Cmd+Shift+H for Hang up", async () => {
    await act(async () => { root.render(createElement(StoreProvider, null, createElement(LiveCallHost))); });
    const mute = new KeyboardEvent("keydown", { key: "M", metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(mute); });
    expect(fixture.liveKey).not.toHaveBeenCalled();
    expect(mute.defaultPrevented).toBe(false);
    const hangUp = new KeyboardEvent("keydown", { key: "H", metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(hangUp); });
    expect(fixture.liveKey).toHaveBeenCalledTimes(1);
  });
});
