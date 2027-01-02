// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the empty box says the words
// of the layout the person wears in a 1:1 conversation ("Reply…" under the
// claude layout); without words of its own a layout keeps "Message {bot} · {role}".
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { appendDraftAttachments, replaceDraftAttachment } from "@/lib/drafts";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, messageBar } from "@/lib/interface-layout";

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
  messageBar.set("compact");
  vi.unstubAllGlobals();
});

describe("the empty box's words come from the layout", () => {
  it("keeps the Grok field and its accessible name together on the inline bar", () => {
    interfaceLayoutChoice.set("grok");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(container.querySelector("[data-composer-inline]")).not.toBeNull();
    expect(placeholder()).toBe("Message Nova · Chief of staff");
    expect(container.querySelector("textarea")!.getAttribute("aria-label")).toBe(placeholder());
  });

  it("uses the skin's placeholder ink in Grok", () => {
    interfaceLayoutChoice.set("grok");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(container.querySelector("[data-composer-box]")!.className).not.toContain("--skin-composer-placeholder:");
  });

  it("moves Grok controls below a wrapped draft and restores the short row", async () => {
    interfaceLayoutChoice.set("grok");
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

  // #11827: fewer lines resize the sizer, so a key under several lines has nothing to measure
  it.each(["claude", "grok"] as const)("reads no layout per key under several lines: %s", async (layout) => {
    interfaceLayoutChoice.set(layout);
    const resizes: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: () => void) {}
      observe(target: Element) { if (target.matches("[data-composer-row]")) resizes.push(this.callback); }
      disconnect() {}
    });
    flushSync(() => root.render(createElement(Composer, { bot })));
    const row = container.querySelector("[data-composer-row]")!;
    const sizer = row.querySelector<HTMLElement>(".mention-editor-sizer")!;
    sizer.style.lineHeight = "20px";
    let height = 60;
    let reads = 0;
    Object.defineProperty(sizer, "scrollHeight", { get: () => { reads += 1; return height; } });
    const settle = async () => { resizes.forEach((resize) => resize()); await new Promise(requestAnimationFrame); };
    await settle();
    await settle();
    expect(row.hasAttribute("data-wrapped")).toBe(true);
    const key = async () => {
      reads = 0;
      row.dispatchEvent(new Event("input"));
      await new Promise(requestAnimationFrame);
      return reads;
    };
    expect(await key()).toBe(0);
    // back to one line: the controls stand beside it again
    height = 20;
    await settle();
    expect(row.hasAttribute("data-wrapped")).toBe(false);
  });

  it("claude: Reply…", () => {
    interfaceLayoutChoice.set("claude");
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Reply…");
  });

  it("sagax: the bot's name and role, as today", () => {
    flushSync(() => root.render(createElement(Composer, { bot })));
    expect(placeholder()).toBe("Message Nova · Chief of staff");
  });
});

// #9969: a rule meant for one layout's long draft reached every one-line box
// through the class they share. Each layout's box is pinned here with a draft
// taller than one line.
describe("a long draft keeps each layout's own box", () => {
  const ONE_LINE = ["order-none", "basis-auto", "min-w-[12rem]"].map((rule) => `[&_[data-composer-row]>.order-first]:${rule}`);
  // from 35rem the compact bar never wraps: its field narrows (#10143)
  const ONE_ROW = ["basis-[12rem]", "min-w-[3rem]"].map((rule) => `@min-[35rem]/composer:[&_[data-composer-row]>.order-first]:${rule}`);
  const UNTIL_WRAPPED = ["order-none", "basis-auto", "min-w-[12rem]"].map((rule) => `[&_[data-composer-row]:not([data-wrapped])>.order-first]:${rule}`);

  it.each([
    { name: "sagax, compact", layout: "sagax", bar: "compact", rules: [...ONE_LINE, ...ONE_ROW], wrapped: false },
    { name: "sagax, expanded", layout: "sagax", bar: "expanded", rules: [], wrapped: false },
    { name: "claude", layout: "claude", bar: "compact", rules: UNTIL_WRAPPED, wrapped: true },
    { name: "dots", layout: "dots", bar: "compact", rules: [], wrapped: false },
    { name: "grok", layout: "grok", bar: "compact", rules: UNTIL_WRAPPED, wrapped: true },
  ] as const)("$name", async ({ layout, bar, rules, wrapped }) => {
    const resizes: ((entries: ResizeObserverEntry[]) => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: (entries: ResizeObserverEntry[]) => void) { resizes.push(callback); }
      observe() {}
      disconnect() {}
    });
    interfaceLayoutChoice.set(layout);
    messageBar.set(bar);
    flushSync(() => root.render(createElement(Composer, { bot })));
    const row = container.querySelector("[data-composer-row]")!;
    const sizer = row.querySelector<HTMLElement>(".mention-editor-sizer")!;
    sizer.style.lineHeight = "20px";
    Object.defineProperty(sizer, "scrollHeight", { get: () => 60 });
    resizes.forEach((resize) => resize([]));
    await new Promise(requestAnimationFrame);
    const box = container.querySelector("[data-composer-box]")!;
    expect([...box.classList].filter((rule) => rule.includes(">.order-first]"))).toEqual(rules);
    expect(row.hasAttribute("data-wrapped")).toBe(wrapped);
  });
});

it("stops announcing progress after an upload fails and keeps the failed file in the draft", () => {
  const id = `bot:${bot.id}:${bot.threadId}`;
  const file = { kind: "file" as const, id: "item", name: "plan.txt", size: 1, path: "" };
  flushSync(() => root.render(createElement(Composer, { bot })));
  const idle = placeholder();
  try {
    flushSync(() => appendDraftAttachments(id, [{ ...file, uploading: true }]));
    expect(placeholder()).toBe("Attaching files…");
    flushSync(() => { replaceDraftAttachment(id, file.id, { ...file, uploading: false, uploadError: "offline" }); });
    expect(container.querySelector("[data-composer-attachments]")?.textContent).toContain("offline");
    expect(placeholder()).toBe(idle);
  } finally {
    flushSync(() => { replaceDraftAttachment(id, file.id, null); });
  }
});
