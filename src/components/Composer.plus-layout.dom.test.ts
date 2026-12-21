// @vitest-environment happy-dom
// #8712: the + menu of the Claude Duet layout offers files and window capture where supported;
// GIF, Teach a task and Listen to a conversation are not in it. Every other
// layout keeps the whole list (the default Sagax layout included).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, useInterfaceLayout } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";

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

const intake = vi.hoisted(() => vi.fn(async (_files: File[]) => ({ attachments: [] })));
vi.mock("@/lib/composer-attachments", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/composer-attachments")>(),
  intakeFiles: intake,
}));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
};

let root: Root;
let container: HTMLDivElement;
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());
const menuItems = () => [...container.querySelectorAll<HTMLElement>("[data-composer-plus-item]")].map((item) => item.dataset.composerPlusItem);

beforeEach(() => {
  intake.mockClear();
  setLocale("en");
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
  vi.unstubAllGlobals();
});

describe("the + menu per layout (#8712)", () => {
  it("duet: Attach files alone", () => {
    selectLayoutForViewport("duet");
    function LayoutProbe() {
      return createElement("span", { "data-layout": useInterfaceLayout().id });
    }
    flushSync(() => root.render(createElement(LayoutProbe)));
    expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach"]);
  });

  it("duet: the window picker opens from the second row and cancellation leaves the draft alone", async () => {
    const pickWindow = vi.fn(async () => null);
    vi.stubGlobal("ogb", { pickWindow });
    selectLayoutForViewport("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach", "capture-window"]);
    click(container.querySelector('[data-composer-plus-item="capture-window"]'));
    expect(pickWindow).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(intake).not.toHaveBeenCalled();
  });

  it("duet: the selected image enters the same upload path as a picked file", async () => {
    vi.stubGlobal("ogb", { pickWindow: async () => ({ png: "aW1hZ2U=" }) });
    selectLayoutForViewport("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    click(container.querySelector('[data-composer-plus-item="capture-window"]'));
    await vi.waitFor(() => expect(intake).toHaveBeenCalledOnce());
    expect(intake.mock.calls[0][0]).toEqual([expect.objectContaining({ type: "image/png", size: 5 })]);
  });

  it("duet: a browser screen pick is stopped without attaching it", async () => {
    const stop = vi.fn();
    const track = { getSettings: () => ({ displaySurface: "monitor" }), stop };
    const getDisplayMedia = vi.fn(async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
    vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia } });
    selectLayoutForViewport("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    click(container.querySelector('[data-composer-plus-item="capture-window"]'));
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(intake).not.toHaveBeenCalled();
  });

  it("sagax (the default): the whole list, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach", "gif", "teach", "listen"]);
  });
});