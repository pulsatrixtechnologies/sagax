// @vitest-environment happy-dom
// The conversation's one "..." button (owner, 2026-10-14): Copy, Export ›
// (owner, 2026-10-16), then the Inspector and the Data window when they are on. It replaces the
// header's separate Share, Inspector, Data and panel buttons.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { ExportTranscriptMenu } from "./ExportTranscriptMenu";

let root: Root | null = null;
const render = (props: Partial<Parameters<typeof ExportTranscriptMenu>[0]> = {}) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const messages = [{ id: "m1", role: "user", text: "Hello", at: 1 }] as unknown as Message[];
  flushSync(() => root!.render(createElement(ExportTranscriptMenu, { title: "Scout", messages, botName: "Scout", ...props })));
  return container;
};
// The popover portals to document.body (it must draw above the composer dock,
// #8499), so the menu's rows are read from the document, not the render root.
const menuRoot = () => document.body;
const open = (container: HTMLElement) => {
  flushSync(() => container.querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click());
  return [...menuRoot().querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((item) => item.textContent?.trim());
};
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
  setLocale("en");
});

describe("the conversation's ... menu", () => {
  it("offers Split right and Split down when the conversation can open in a section (#1504)", () => {
    const onSplit = vi.fn();
    const container = render({ onSplit });
    expect(open(container)).toEqual(["Copy as Markdown", "Download as .md", "Split right", "Split down"]);
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>('[data-conversation-split="bottom"]')!.click());
    expect(onSplit).toHaveBeenCalledWith("bottom");
    expect(container.querySelector("[data-conversation-menu]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("offers Split even before the first message", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root!.render(createElement(ExportTranscriptMenu, { title: "Scout", messages: [], onSplit: vi.fn() })));
    expect(open(container)).toEqual(["Split right", "Split down"]);
  });

  it("is one round button named More options, not a Share icon", () => {
    const container = render();
    const button = container.querySelector<HTMLButtonElement>("[data-conversation-menu]")!;
    expect(button.getAttribute("aria-label")).toBe("More options");
    expect(button.querySelector("svg.lucide-ellipsis, svg.lucide-more-horizontal")).not.toBeNull();
  });

  it("lists Copy, then Export › (the .md and the bot zip), then the Inspector and Data when given", () => {
    const onExportBot = vi.fn();
    const onToggleInspector = vi.fn();
    const onOpen = vi.fn();
    const container = render({ onExportBot, onToggleInspector, inspectorOpen: true, data: { label: "Open the Data window", onOpen } });
    expect(open(container)).toEqual(["Copy as Markdown", "Export", "Inspector", "Open the Data window"]);
    // one divider, before the tools; no headings
    expect(menuRoot().querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(container.textContent).not.toContain("Export the conversation");
    expect(menuRoot().querySelector("[data-conversation-inspector]")!.getAttribute("aria-checked")).toBe("true");
    const trigger = menuRoot().querySelector<HTMLButtonElement>("[data-export-submenu]")!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    flushSync(() => trigger.click());
    const choices = menuRoot().querySelector("[data-export-choices]")!;
    expect([...choices.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim())).toEqual(["Download as .md", "Export the bot (.zip)"]);
    flushSync(() => choices.querySelector<HTMLButtonElement>("[data-export-bot-zip]")!.click());
    expect(onExportBot).toHaveBeenCalledOnce();
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click());
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-data-window-button]")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("closes the submenu with the left arrow and gives focus back to Export", () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    const trigger = menuRoot().querySelector<HTMLButtonElement>("[data-export-submenu]")!;
    flushSync(() => trigger.click());
    const choice = menuRoot().querySelector<HTMLButtonElement>("[data-export-choices] [role=menuitem]")!;
    choice.focus();
    flushSync(() => choice.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(menuRoot().querySelector("[data-export-choices]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves out what is off: no Inspector in Simple mode, no Data without the experiment", () => {
    expect(open(render())).toEqual(["Copy as Markdown", "Download as .md"]);
  });

  it("says it in French", () => {
    setLocale("fr");
    const container = render({ onToggleInspector: vi.fn() });
    expect(container.querySelector("[data-conversation-menu]")!.getAttribute("aria-label")).toBe("Plus d'options");
    expect(open(container)).toEqual(["Copier en Markdown", "Télécharger en .md", "Inspecteur"]);
  });
});
