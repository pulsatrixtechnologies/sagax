// @vitest-environment happy-dom
// Pasting a web address over selected words makes one markdown link.
// One insertText is the undo entry that restores those words.
// Captures, before and after: docs/screenshots/paste-link-11262 (#11262).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { restoreComposerDraft } from "@/lib/drafts";
import { threadRefUrl } from "@/lib/thread-refs";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: {
      ...original.initialState,
      selectedId: bot.id,
      bots: [bot],
      instances: [{
        instanceId: "fake", driverKind: "claude", displayName: "Fake",
        capabilities: { agentsMcp: true },
      }],
    },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";
import { ThreadRefsProvider } from "./ThreadRefs";

const bot: Bot = {
  id: "paste-link-bot", threadId: "paste-link-thread", name: "Atlas", title: "", description: "",
  color: "blue", notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
  tasks: [{ threadId: "qa-1", title: "QA notes", createdAt: 1 }],
};
const draftId = `bot:${bot.id}:${bot.threadId}`;
const WORDS = "see the docs today";
const DOCS_AT = WORDS.indexOf("docs");

describe("paste a web address over selected words", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root.render(createElement(ThreadRefsProvider, null, createElement(Composer, { bot }))));
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function field(text = WORDS): HTMLTextAreaElement {
    flushSync(() => restoreComposerDraft(draftId, { text, attachments: [] }));
    const input = container.querySelector("textarea");
    if (!input) throw new Error("composer field missing");
    input.focus();
    return input;
  }

  function paste(input: HTMLTextAreaElement, data: string, from: number, to: number) {
    input.setSelectionRange(from, to);
    const transfer = new DataTransfer();
    transfer.setData("text/plain", data);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer });
    flushSync(() => input.dispatchEvent(event));
    return event;
  }

  it("replaces the selection with one link and asks for one undo entry", () => {
    if (typeof document.execCommand !== "function") {
      Object.defineProperty(document, "execCommand", { configurable: true, writable: true, value: () => false });
    }
    const exec = vi.spyOn(document, "execCommand").mockImplementation(() => false);
    const input = field();
    const event = paste(input, "https://example.com/guide", DOCS_AT, DOCS_AT + "docs".length);
    expect(event.defaultPrevented).toBe(true);
    expect(exec).toHaveBeenCalledWith("insertText", false, "[docs](https://example.com/guide)");
    expect(input.value).toBe("see the [docs](https://example.com/guide) today");
  });

  it("keeps parentheses in a web address inside the destination", () => {
    const input = field();
    paste(input, "https://example.test/wiki/A_(B)", DOCS_AT, DOCS_AT + 4);
    expect(input.value).toBe("see the [docs](<https://example.test/wiki/A_(B)>) today");
  });

  it("leaves any other paste alone, including a thread address", () => {
    const input = field();
    const plain = paste(input, "hello", DOCS_AT, DOCS_AT + "docs".length);
    expect(plain.defaultPrevented).toBe(false);
    expect(input.value).toBe(WORDS);

    for (const data of ["mailto:ada@example.test", "https://?", "https://example.test some words"]) {
      expect(paste(input, data, DOCS_AT, DOCS_AT + 4).defaultPrevented).toBe(false);
    }

    const caret = field();
    const none = paste(caret, "https://example.com/guide", WORDS.length, WORDS.length);
    expect(none.defaultPrevented).toBe(false);
    expect(caret.value).toBe(WORDS);

    const lines = "one\ntwo";
    const acrossField = field(lines);
    const across = paste(acrossField, "https://example.com/guide", 0, lines.length);
    expect(across.defaultPrevented).toBe(false);
    expect(acrossField.value).toBe(lines);

    const threadField = field();
    const thread = paste(threadField, threadRefUrl({ botId: bot.id, threadId: "qa-1" }), DOCS_AT, DOCS_AT + "docs".length);
    expect(thread.defaultPrevented).toBe(true);
    expect(threadField.value).toBe("see the #QA notes today");
  });
});
