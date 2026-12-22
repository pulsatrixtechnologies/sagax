// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, useInterfaceLayout } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";

const dispatch = vi.fn();
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true, agentsMcp: true } }] },
    dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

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
  it("duet: media and bot actions", () => {
    selectLayoutForViewport("duet");
    function LayoutProbe() {
      return createElement("span", { "data-layout": useInterfaceLayout().id });
    }
    flushSync(() => root.render(createElement(LayoutProbe)));
    expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["photos", "attach", "plugins", "skills", "new"]);
  });

  it("offers camera capture when supported and keeps photos separate from files", () => {
    selectLayoutForViewport("duet");
    Object.defineProperty(HTMLInputElement.prototype, "capture", { configurable: true, writable: true });
    try {
      flushSync(() => root.render(createElement(Composer, { bot })));
      click(container.querySelector("[data-composer-plus]"));
      expect(menuItems()).toEqual(["camera", "photos", "attach", "plugins", "skills", "new"]);
      expect(container.querySelector('input[capture="environment"]')?.getAttribute("accept")).toBe("image/*");
      expect(container.querySelector('input[multiple][accept="image/*"]')).not.toBeNull();
      expect(container.querySelector('input[multiple]:not([accept])')).not.toBeNull();
    } finally {
      Reflect.deleteProperty(HTMLInputElement.prototype, "capture");
    }
  });

  it.each(["plugins", "skills", "new"])("opens %s for the current bot", (id) => {
    selectLayoutForViewport("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    click(container.querySelector(`[data-composer-plus-item="${id}"]`));
    expect(dispatch).toHaveBeenCalledWith(id === "new" ? { type: "newTask", botId: bot.id }
      : { type: "togglePlugins", surface: "apps", open: true, page: id, botId: bot.id });
  });

  it("sagax (the default): the whole list, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach", "gif", "teach", "listen"]);
  });
});