// @vitest-environment happy-dom
// #8701: the + menu of the Claude layout carries the rows its reference
// documents and none of GIF, Teach a task and Listen to a conversation:
// Attach files, this bot's connections (the panel Capabilities opens for
// it), Research and, before the first message only, the conversation's memory as a
// switch (the existing confidential conversation, behind its confirmation).
// The default Sagax layout keeps its whole list.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { commitDraftText, currentDraftText } from "@/lib/drafts";
import { hideInZone, placeComposerResearch, setComposerSide } from "@/lib/ui-layout/draft";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { setLocale } from "@/lib/i18n";
import { GreetingHomeProvider } from "@/lib/greeting-home";
import { interfaceLayoutChoice } from "@/lib/interface-layout";

const dispatch = vi.fn();
let bot: Bot;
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

const nova = (extra: Partial<Bot> = {}): Bot => ({
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" }, ...extra,
} as Bot);
const said = [{ id: "m1", role: "user", content: "hello", createdAt: 1 }] as unknown as Bot["messages"];

let root: Root;
let container: HTMLDivElement;
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());
const menuItems = () => [...container.querySelectorAll<HTMLElement>("[data-composer-plus-item]")].map((item) => item.dataset.composerPlusItem);
const item = (id: string) => container.querySelector<HTMLElement>(`[data-composer-plus-item="${id}"]`);
/** `home`: the conversation shows the layout's greeting (nothing sent yet). */
const mount = (home: boolean) => flushSync(() => root.render(createElement(GreetingHomeProvider, { value: home }, createElement(Composer, { bot }))));
const openPlus = () => click(container.querySelector("[data-composer-plus]"));

beforeEach(() => {
  setLocale("en");
  dispatch.mockReset();
  bot = nova();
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
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

describe("the + menu of the Claude layout (#8701)", () => {
  it("in a conversation: Attach files, Connections and Research; no GIF, teach nor listen, no memory switch once a message was sent", () => {
    interfaceLayoutChoice.set("claude");
    bot = nova({ messages: said });
    mount(false);
    openPlus();
    expect(menuItems()).toEqual(["attach", "connections", "research"]);
    expect(item("connections")!.textContent).toContain("Connections");
  });

  it("sends Research with the unchanged question for one turn", () => {
    interfaceLayoutChoice.set("claude");
    const id = "bot:nova:t-nova";
    const question = "How do tides work?";
    commitDraftText(id, question);
    try {
      mount(false);
      openPlus();
      click(item("research"));
      expect(currentDraftText(id)).toBe(question);
      openPlus();
      expect(item("research")?.getAttribute("aria-checked")).toBe("true");
      click(item("research"));
      expect(container.querySelector("[data-composer-research]")).toBeNull();
      openPlus();
      click(item("research"));
      click(container.querySelector("[data-composer-send]"));
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
        type: "send", text: question, dataContext: { research: true },
      }));
      expect(container.querySelector("[data-composer-research]")).toBeNull();
    } finally {
      commitDraftText(id, "");
    }
  });

  it("can remove Research after editing without rewriting the draft", () => {
    interfaceLayoutChoice.set("claude");
    const id = "bot:nova:t-nova";
    mount(false);
    openPlus();
    click(item("research"));
    flushSync(() => commitDraftText(id, "Note: revised question"));
    click(container.querySelector("[data-composer-research]"));
    openPlus();
    expect(item("research")?.getAttribute("aria-checked")).toBe("false");
    click(item("research"));
    expect(currentDraftText(id)).toBe("Note: revised question");
    commitDraftText(id, "");
  });

  it("omits Research on external runtimes", () => {
    interfaceLayoutChoice.set("claude");
    bot = nova({ researchUnavailable: true });
    mount(false);
    openPlus();
    expect(item("research")).toBeNull();
  });

  it("omits Research when the bot cannot use agent tools", () => {
    interfaceLayoutChoice.set("claude");
    bot = nova({ toolScope: { deny: ["mcp:agents:*"] } });
    mount(false);
    openPlus();
    expect(item("research")).toBeNull();
  });

  it("keeps the marker beside the + until the person moves it, and clears it when the + is hidden", () => {
    interfaceLayoutChoice.set("claude");
    mount(false);
    openPlus();
    click(item("research"));
    const order = () => [...container.querySelectorAll('[data-ui-zone="composerBar"][data-ui-movable]')].map((node) => node.getAttribute("data-ui-movable"));
    expect(order().slice(0, 2)).toEqual(["plus", "research"]);
    const layout = getUiLayout();
    flushSync(() => setUiLayout(setComposerSide(placeComposerResearch(layout), "research", "right")));
    expect(container.querySelector("[data-composer-actions] [data-composer-research]")).toBeTruthy();
    flushSync(() => setUiLayout(hideInZone(layout, "composerBar", "plus")));
    expect(container.querySelector("[data-composer-research]")).toBeNull();
    flushSync(() => setUiLayout(layout));
    openPlus();
    expect(item("research")?.getAttribute("aria-checked")).toBe("false");
  });

  it("hides Research, its row and its marker, by its own entry of the message bar", () => {
    interfaceLayoutChoice.set("claude");
    mount(false);
    openPlus();
    click(item("research"));
    flushSync(() => setUiLayout(hideInZone(getUiLayout(), "composerBar", "research")));
    expect(container.querySelector("[data-composer-research]")).toBeNull();
    openPlus();
    expect(menuItems()).toEqual(["attach", "connections"]);
  });

  it.each(["sagax", "dots", "grok", "duet"] as const)("%s keeps Research out of its menu", (layout) => {
    interfaceLayoutChoice.set(layout);
    mount(false);
    openPlus();
    expect(menuItems()).toContain("attach");
    expect(item("research")).toBeNull();
  });

  it("Connections opens this bot's connections, the panel Capabilities opens", () => {
    interfaceLayoutChoice.set("claude");
    mount(false);
    openPlus();
    click(item("connections"));
    expect(dispatch).toHaveBeenCalledWith({ type: "togglePlugins", open: true, surface: "apps", botId: "nova" });
  });

  it("before the first message: the memory switch, on; turning it off asks first, then makes the conversation confidential", () => {
    interfaceLayoutChoice.set("claude");
    mount(true);
    openPlus();
    expect(menuItems()).toEqual(["attach", "connections", "research", "memory"]);
    const memory = item("memory")!;
    expect(memory.getAttribute("role")).toBe("menuitemcheckbox");
    expect(memory.getAttribute("aria-checked")).toBe("true");
    expect(memory.textContent).toContain("Memory");
    click(memory);
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "makeTaskConfidential" }));
    click(document.querySelector("[data-confirm-action]"));
    expect(dispatch).toHaveBeenCalledWith({ type: "makeTaskConfidential", botId: "nova", threadId: "t-nova" });
  });

  it("a conversation already confidential: the switch reads off and cannot be turned back on", () => {
    interfaceLayoutChoice.set("claude");
    bot = nova({ tasks: [{ threadId: "t-nova", title: "", createdAt: 5, confidential: true }] as never });
    mount(true);
    openPlus();
    const memory = item("memory")!;
    expect(memory.getAttribute("aria-checked")).toBe("false");
    expect(memory.hasAttribute("disabled")).toBe(true);
  });

  it("the greeting over a conversation that already holds messages (a new topic): no switch, it would reach what was said before", () => {
    interfaceLayoutChoice.set("claude");
    bot = nova({ messages: said });
    mount(true);
    openPlus();
    expect(menuItems()).toEqual(["attach", "connections", "research"]);
  });

  it("sagax (the default): the whole list, as before, with or without a greeting context", () => {
    mount(true);
    openPlus();
    expect(menuItems()).toEqual(["attach", "gif", "teach", "listen"]);
  });
});
