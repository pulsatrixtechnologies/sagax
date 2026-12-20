// @vitest-environment happy-dom
// #8712: the + menu of the Claude Duet layout offers Attach files alone;
// GIF, Teach a task and Listen to a conversation are not in it. Every other
// layout keeps the whole list (the default Sagax layout included).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, useInterfaceLayout } from "@/lib/interface-layout";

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
  it("duet: Attach files alone", () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      media, matches: false, addEventListener() {}, removeEventListener() {},
    }));
    interfaceLayoutChoice.set("duet");
    function LayoutProbe() {
      return createElement("span", { "data-layout": useInterfaceLayout().id });
    }
    flushSync(() => root.render(createElement(LayoutProbe)));
    expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach"]);
  });

  it("sagax (the default): the whole list, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    click(container.querySelector("[data-composer-plus]"));
    expect(menuItems()).toEqual(["attach", "gif", "teach", "listen"]);
  });
});