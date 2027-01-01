// @vitest-environment happy-dom
// Pasting a web address over selected words makes one markdown link.
// One insertText is the undo entry that restores those words.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { restoreComposerDraft } from "@/lib/drafts";
import { pasteLinkEdit } from "@/lib/paste-link";
import { splitThreadRefsForDisplay, threadRefUrl } from "@/lib/thread-refs";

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

// The words between « and » are selected; null is the browser's own paste.
describe("edge cases of a web address pasted over selected words", () => {
  const NEW = "https://new.example.org";

  function pasted(marked: string, data = NEW): string | null {
    const start = marked.indexOf("«");
    const end = marked.indexOf("»") - 1;
    const text = marked.replace(/[«»]/g, "");
    const edit = pasteLinkEdit(text, start, end, data);
    return edit && text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  }

  it.each([
    "[2001:«db8»::1]",
    "my_«host»:8000/path",
    "«server»:8080",
    "open [2001:db8::«1»]:8080 today",
    "open «my»_host.example/docs today",
    "open devbox:«3000» today",
    // an address without a scheme on localhost, a named port or an IP address
    "open localhost:3000/«TARGET» please",
    "open localhost/«TARGET» please",
    "open localhost:«3000» please",
    "open 192.0.2.1/«TARGET» please",
    "open 192.0.2.1:8080/a?b=«TARGET» please",
    "open 192.«0.2».1 please",
    "open devbox:3000/«TARGET» please",
    // a line of code indented by four spaces or a tab
    "run:\n\n    curl «BASE_URL»/health",
    "    curl «BASE_URL»/health",
    "run:\n\n\tcurl «BASE_URL»/health",
    "run:\n\n    one\n\n    curl «BASE_URL»",
    "- one\n\n      curl «BASE_URL»",
    // part of a bare domain or of an email address
    "see «example».com today",
    "see example.«com» today",
    "see docs.«example».com today",
    "see «mont»réal.example today",
    "write nom@«example».com today",
    "write «nom»@example.com today",
    "write nom@«example.com» today",
    "write prenom.«nom»@example.com today",
    "see «the example».com today",
    // part of a link whose words hold brackets, and more
    "«see [the [docs]» now](https://old.example.org) today",
    "[the [docs] now](https://old.example.org/«TARGET») today",
    // code, addresses and images
    "a «b `c» d` e",
    "``a «b» ` c``",
    "~~~\n«docs»",
    "open <https://example.org/«TARGET»>",
    "open www.example.org/«TARGET»",
    "open https://«example».org",
    "[docs«](https://»old.example.org)",
    "![a «docs» b](https://example.org/a.png)",
    "![a [«docs»] b](https://example.org/a.png)",
    "see «»docs",
    "«one\ntwo»",
  ])("leaves the native paste: %j", (marked) => {
    expect(pasted(marked)).toBeNull();
  });

  it.each([
    ["I read it.«Then»", `I read it.[Then](${NEW})`],
    ["see «example.com» today", `see [example.com](${NEW}) today`],
    ["see «example.com».", `see [example.com](${NEW}).`],
    ["see «the example.com site» today", `see [the example.com site](${NEW}) today`],
    ["write «nom@example.com» today", `write [nom@example.com](${NEW}) today`],
    ["on «localhost» today", `on [localhost](${NEW}) today`],
    ["on «192.0.2.1» today", `on [192.0.2.1](${NEW}) today`],
    ["example.com «docs»", `example.com [docs](${NEW})`],
    ["see the «docs».", `see the [docs](${NEW}).`],
    ["version 3.«5»", `version 3.[5](${NEW})`],
    ["at 16:30/«docs»", `at 16:30/[docs](${NEW})`],
    // indented, yet not code: the rest of a paragraph, a nested item, a list's paragraph
    ["one\n    «docs»", `one\n    [docs](${NEW})`],
    ["- one\n    - «docs»", `- one\n    - [docs](${NEW})`],
    ["- one\n\n    «docs»", `- one\n\n    [docs](${NEW})`],
    ["run:\n\n    code\n\nsee «docs»", `run:\n\n    code\n\nsee [docs](${NEW})`],
    // words typed with brackets that are no link
    ["see [the «docs»] today", `see [the [docs](${NEW})] today`],
    ["«a [b] c»", `[a \\[b\\] c](${NEW})`],
    ["«a (b) c»", `[a (b) c](${NEW})`],
    ["say «bonjour 👋»", `say [bonjour 👋](${NEW})`],
    ["קרא «מסמך» היום", `קרא [מסמך](${NEW}) היום`],
  ])("still links the words: %j", (marked, linked) => {
    expect(pasted(marked)).toBe(linked);
  });

  it.each([
    ["see [the [«docs»] now](https://old.example.org) today", `see [the [docs] now](${NEW}) today`],
    ["see [«the» [docs] now](https://old.example.org) today", `see [the [docs] now](${NEW}) today`],
    ["see [[«docs»]](https://old.example.org) today", `see [[docs]](${NEW}) today`],
    ["see «[the [docs] now](https://old.example.org)» today", `see [the [docs] now](${NEW}) today`],
    ["see [the \\[«docs»\\] now](https://old.example.org) today", `see [the \\[docs\\] now](${NEW}) today`],
    ["see [the («docs»)](https://old.example.org) today", `see [the (docs)](${NEW}) today`],
    ["see [«docs»](<https://old.example.org/a_(b)>) today", `see [docs](${NEW}) today`],
  ])("replaces the address and never nests a link: %j", (marked, linked) => {
    expect(pasted(marked)).toBe(linked);
  });

  it.each(["javascript:alert(1)", "data:text/html,x", "mailto:nom@example.com", "https://u:p@example.org", "<https://example.org>", "two words"])(
    "leaves the native paste of %s", (data) => {
      expect(pasted("see «docs» today", data)).toBeNull();
    });

  it.each([
    ["see [the `«docs» now](https://old.example.org)", "the `docs now"],
    ["see «the `docs» today", "the `docs"],
    ["foo [«bar [baz»]]", "bar [baz"],
    ["see [the «docs»] today", "docs"],
    ["see [the [«docs»] now](https://old.example.org)", "the [docs] now"],
  ])("draws the intended label in the bubble: %s", (marked, label) => {
    expect(splitThreadRefsForDisplay(pasted(marked, NEW + "/docs")!, [])).toContainEqual({ text: label, href: NEW + "/docs" });
  });

  it.each(["a", "*", ">\n"])("avoids parsing a huge draft of %s on paste", (char) => {
    const text = char.repeat(200_000 / char.length) + " docs";
    const edit = pasteLinkEdit(text, text.length - 4, text.length, NEW);
    expect(edit).toBeNull();
  });

  // The bubble reads a backtick that never closes as code to the end of the
  // message: a link written after it would show its Markdown.
  // words main links, and a backslash that would leave the Markdown as typed
  it.each([["[12:30] restarted", "12"], ["[12:30:45]", "12"], ["[a:b]", "a"],
    ["nas:80", "nas"], ["page:1234", "page"], ["a:8080 b", "a"], ["voir page:12", "page"], ["Chapter:3 is done", "Chapter"], ["ratio a:1", "a"], ["Done.Then we left", "Then"], ["C:\\\\docs now", "docs"]])(
    "links the word of %s", (text, word) => {
      const at = text.indexOf(word);
      expect(pasteLinkEdit(text, at, at + word.length, NEW)?.insert).toBe(`[${word}](${NEW})`);
    });
  it.each([["open C:\\docs now", "docs"], ["a \\word", "word"], ["see my_host:8000/path", "my"]])("keeps the native paste in %s", (text, word) => {
    const at = text.indexOf(word);
    expect(pasteLinkEdit(text, at, at + word.length, NEW)).toBeNull();
  });

  it("writes no link after a lone backtick, where the bubble draws none", () => {
    expect(pasted("a ` then «docs» today")).toBeNull();
    const drawn = (text: string) => splitThreadRefsForDisplay(text, []).some((span) => span.href);
    expect(drawn(`a \` then [docs](${NEW}) today`)).toBe(false);
    expect(drawn(`a then [docs](${NEW}) today`)).toBe(true);
  });
});

it.each(["`ping exa|mple.com now", "`run https://exa|mple.com/a", "say `go to na|s:3000"])(
  "keeps native paste when a literal tick precedes a cut address in %s",
  marked => {
    expect(pasteLinkEdit(marked.replace("|", ""), 0, marked.indexOf("|"), "https://example.org")).toBeNull();
  },
);
