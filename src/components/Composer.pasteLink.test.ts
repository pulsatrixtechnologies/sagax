// @vitest-environment happy-dom
// Pasting a web address over selected words makes one markdown link.
// One insertText is the undo entry that restores those words.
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

  // Each selected word sits where Markdown would be wrong or would nest: the
  // browser's own paste stays, which puts the address in its place.
  it.each([
    ["a fenced block", "```sh\ncurl BASE_URL/health\n```", "BASE_URL"],
    ["a fence still open", "```\ncurl BASE_URL/health", "BASE_URL"],
    ["a tilde fence", "~~~\ncurl BASE_URL/health\n~~~", "BASE_URL"],
    ["a backtick span", "run `curl BASE_URL/health` now", "BASE_URL"],
    ["a whole backtick span's words", "set `BASE_URL` now", "BASE_URL"],
    ["one end of a backtick span", "run `curl BASE_URL` now", "run `curl"],
    ["a web address", "open https://example.org/go?next=TARGET please", "TARGET"],
    ["the end of a web address and more", "open https://example.org/go?next=TARGET please", "TARGET please"],
    ["an address with no scheme", "open example.org/go?next=TARGET please", "TARGET"],
    ["an address of another kind", "open ftp://example.org/TARGET please", "TARGET"],
    ["the address of a link", "see [docs](https://example.org/TARGET) today", "TARGET"],
    ["part of a link and more", "see [docs](https://example.org/a) today", "see [docs"],
    ["a link and other words", "see [docs](https://example.org/a) today", "see [docs](https://example.org/a)"],
    ["an image's words", "see ![docs](https://example.org/a.png) today", "docs"],
    ["words after a !", "see !docs today", "docs"],
  ])("leaves the native paste inside %s", (_place, text, selected) => {
    const input = field(text);
    const at = text.indexOf(selected);
    expect(paste(input, "https://api.example.org", at, at + selected.length).defaultPrevented).toBe(false);
    expect(input.value).toBe(text);
  });

  it.each([
    ["words after a code span", "run `x` then docs", "docs", "run `x` then [docs](https://api.example.org)"],
    ["words after a closed fence", "```\nx\n```\nsee docs", "docs", "```\nx\n```\nsee [docs](https://api.example.org)"],
    ["a whole code span", "set `BASE_URL` now", "`BASE_URL`", "set [`BASE_URL`](https://api.example.org) now"],
    ["words beside an address", "https://example.org/a docs", "docs", "https://example.org/a [docs](https://api.example.org)"],
    ["words beside a link", "[one](https://example.org/a) docs", "docs", "[one](https://example.org/a) [docs](https://api.example.org)"],
    ["words with a slash", "and/or", "or", "and/[or](https://api.example.org)"],
  ])("still links %s", (_place, text, selected, linked) => {
    const input = field(text);
    const at = text.lastIndexOf(selected);
    expect(paste(input, "https://api.example.org", at, at + selected.length).defaultPrevented).toBe(true);
    expect(input.value).toBe(linked);
  });

  it.each([
    ["the same words", "docs"],
    ["one of its words", "team docs"],
    ["the whole link", "[docs](https://old.example.org/a)"],
  ])("gives a link its new address when pasted over %s", (_what, selected) => {
    const label = selected === "team docs" ? "team docs" : "docs";
    const text = `see [${label}](https://old.example.org/a) today`;
    const input = field(text);
    const picked = selected === "team docs" ? "docs" : selected;
    const at = text.indexOf(picked);
    const event = paste(input, "https://example.org/new_(1)", at, at + picked.length);
    expect(event.defaultPrevented).toBe(true);
    expect(input.value).toBe(`see [${label}](<https://example.org/new_(1)>) today`);
  });

  it("corrects a pasted link by the same gesture, as one undo entry", () => {
    const input = field();
    paste(input, "https://old.example.org/a", DOCS_AT, DOCS_AT + 4);
    if (typeof document.execCommand !== "function") {
      Object.defineProperty(document, "execCommand", { configurable: true, writable: true, value: () => false });
    }
    const replaced: string[] = [];
    vi.spyOn(document, "execCommand").mockImplementation((_command, _ui, text) => {
      replaced.push(input.value.slice(input.selectionStart, input.selectionEnd), text ?? "");
      return false;
    });
    paste(input, "https://example.org/b", input.value.indexOf("docs"), input.value.indexOf("docs") + 4);
    expect(replaced).toEqual(["(https://old.example.org/a)", "(https://example.org/b)"]);
    expect(input.value).toBe("see the [docs](https://example.org/b) today");
  });
});
