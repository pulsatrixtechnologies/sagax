// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the empty box says the words
// of the layout the person wears in a 1:1 conversation ("Message" under the
// duet layout, as Claude Duet's pill says it); without words of its own a
// layout keeps "Message {bot} · {role}".
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true } }] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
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
const placeholder = () => container.querySelector("textarea")!.getAttribute("placeholder");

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

describe("the empty box's words come from the layout", () => {
  it("keeps the Grok field and its accessible name together on the inline bar", () => {
    selectLayoutForViewport("grok");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(container.querySelector("[data-composer-inline]")).not.toBeNull();
    expect(placeholder()).toBe("Message Nova · Chief of staff");
    expect(container.querySelector("textarea")!.getAttribute("aria-label")).toBe(placeholder());
  });

  it("uses the skin's placeholder ink in Grok", () => {
    selectLayoutForViewport("grok");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(container.querySelector("[data-composer-box]")!.className).not.toContain("--skin-composer-placeholder:");
  });

  it("moves Grok controls below a wrapped draft and restores the short row", async () => {
    selectLayoutForViewport("grok");
    const callbacks: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      callback: () => void;
      constructor(callback: () => void) { this.callback = callback; }
      observe(target: Element) {
        if (target.matches("[data-composer-row]")) {
          callbacks.push(this.callback);
        }
      }
      disconnect() {}
    });
    flushSync(() => root.render(createElement(Composer, { bot })));
    const row = container.querySelector("[data-composer-row]")!;
    const sizer = row.querySelector<HTMLElement>(".mention-editor-sizer")!;
    sizer.style.lineHeight = "20px";
    let height = 40;
    Object.defineProperty(sizer, "scrollHeight", { get: () => height });
    callbacks.forEach((resize) => resize());
    await new Promise(requestAnimationFrame);
    expect(row.hasAttribute("data-wrapped")).toBe(true);
    height = 20;
    callbacks.forEach((resize) => resize());
    await new Promise(requestAnimationFrame);
    expect(row.hasAttribute("data-wrapped")).toBe(false);
  });

  it("duet: Message", () => {
    selectLayoutForViewport("duet");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Message");
  });

  it("sagax: the bot's name and role, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Message Nova · Chief of staff");
  });
});
