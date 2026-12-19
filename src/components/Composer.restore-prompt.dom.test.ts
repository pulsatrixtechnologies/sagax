// @vitest-environment happy-dom
// #8717: Up in an empty message box. In the dots layout it brings the
// person's previous prompt back into the box, as the list published for the
// app that hosts that conversation says, and edits nothing. Every other
// layout keeps Sagax's own: it opens the last message for editing.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { currentDraftText, restoreComposerDraft } from "@/lib/drafts";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { agentsMcp: true } }] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "up-bot", threadId: "up-thread", name: "Atlas", title: "", description: "",
  color: "blue", notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
};
const draftId = `bot:${bot.id}:${bot.threadId}`;

let root: Root;
let container: HTMLDivElement;
const onEditLast = vi.fn();

function mount(layout: InterfaceLayoutId, lastPrompt: string | null = "Book the room for Friday") {
  interfaceLayoutChoice.set(layout);
  flushSync(() => root.render(createElement(Composer, { bot, onEditLast, lastPrompt: lastPrompt ?? undefined })));
  return container.querySelector("textarea")!;
}

function up(input: HTMLTextAreaElement) {
  const event = new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true });
  flushSync(() => input.dispatchEvent(event));
  return event.defaultPrevented;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Up in an empty message box", () => {
  it("brings the previous prompt back in the dots layout, and edits nothing", () => {
    const input = mount("dots");
    expect(up(input)).toBe(true);
    expect(currentDraftText(draftId)).toBe("Book the room for Friday");
    expect(onEditLast).not.toHaveBeenCalled();
  });

  it("does nothing in the dots layout when the person has sent nothing yet", () => {
    const input = mount("dots", null);
    expect(up(input)).toBe(false);
    expect(currentDraftText(draftId)).toBe("");
    expect(onEditLast).not.toHaveBeenCalled();
  });

  it.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "dots"))("opens the last message for editing in the %s layout, the box left empty", (layout) => {
    const input = mount(layout);
    expect(up(input)).toBe(true);
    expect(onEditLast).toHaveBeenCalledTimes(1);
    expect(currentDraftText(draftId)).toBe("");
  });
});
