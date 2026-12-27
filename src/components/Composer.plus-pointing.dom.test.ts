// @vitest-environment happy-dom
// #9689: the + menu's "Point at the screen" row and the key beside it, in every
// layout's list, offered only where the desktop app can start pointing.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";

let bot: Bot;
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true, agentsMcp: true } }] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";

const nova = (extra: Partial<Bot> = {}): Bot => ({
  id: "nova", threadId: "t-nova", name: "Nova", title: "", description: "", color: "green", notifications: false,
  unread: false, messages: [], modelSelection: { instanceId: "fake", model: "fake" }, ...extra,
} as Bot);

let root: Root;
let container: HTMLDivElement;
const point = vi.fn();
let shortcut: string | null = "Alt+Space";
const bridge = () => ({ point, pointing: () => ({ shortcut }), subscribe: () => () => {}, snapshot() {} });
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());
const mount = (props: { bot?: Bot; group?: Group } = { bot }) => flushSync(() => root.render(createElement(Composer, props)));
const openPlus = () => click(container.querySelector("[data-composer-plus]"));
const row = () => container.querySelector<HTMLElement>('[data-composer-plus-item="point"]');
const ids = () => [...container.querySelectorAll<HTMLElement>("[data-composer-plus-item]")].map((node) => node.dataset.composerPlusItem);

beforeEach(() => {
  setLocale("en");
  point.mockReset();
  shortcut = "Alt+Space";
  bot = nova();
  window.ogb = { platform: "darwin", quickBar: bridge() } as unknown as Window["ogb"];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  interfaceLayoutChoice.set("sagax");
  window.ogb = undefined;
  vi.unstubAllGlobals();
});

describe("Point at the screen in the + menu (#9689)", () => {
  it.each(INTERFACE_LAYOUT_IDS)("%s: the row follows Attach files, with the key held, and starts pointing for this bot", (layout) => {
    interfaceLayoutChoice.set(layout);
    mount();
    openPlus();
    expect(ids().slice(0, ids().indexOf("point") + 1)).toContain("attach");
    expect(row()!.textContent).toContain("Point at the screen");
    expect(row()!.textContent).toContain("Option+Space");
    click(row());
    expect(point).toHaveBeenCalledExactlyOnceWith("nova");
  });

  it("reads the key again each time the menu opens", () => {
    mount();
    openPlus();
    expect(row()!.textContent).toContain("Option+Space");
    openPlus();
    shortcut = null;
    openPlus();
    expect(row()!.textContent).toBe("Point at the screen");
    openPlus();
    shortcut = "Alt+Space";
    openPlus();
    expect(row()!.textContent).toContain("Option+Space");
  });

  it("is not offered without the desktop bridge", () => {
    window.ogb = undefined;
    mount();
    openPlus();
    expect(ids()).toContain("attach");
    expect(row()).toBeNull();
  });

  it("is not offered where the app says pointing cannot start", () => {
    window.ogb = { quickBar: { ...bridge(), pointing: () => null } } as unknown as Window["ogb"];
    mount();
    openPlus();
    expect(row()).toBeNull();
  });

  it("is not offered in a room: pointing writes to the person's own bot", () => {
    mount({ group: { id: "g", name: "Room", botIds: ["nova"], messages: [], threadId: "t-g" } as unknown as Group });
    openPlus();
    expect(row()).toBeNull();
  });

  it("is not offered for another person's bot", () => {
    bot = nova({ ownerUserId: "someone-else" } as Partial<Bot>);
    mount();
    openPlus();
    expect(row()).toBeNull();
  });
});
