// @vitest-environment happy-dom
// A code block that mounts away from the screen (a row drawn ahead of the scroll) is coloured while the page is idle,
// one block per idle period, so scrolling a long chat never loads the highlighter or tokenizes several blocks in one
// stretch. A block on screen, or one that comes near before its turn, is coloured at once.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shiki = vi.hoisted(() => ({ codeToHtml: vi.fn((code: string) => `<pre class="shiki"><code><span class="line">${code}</span></code></pre>`) }));
vi.mock("shiki/core", () => ({
  createHighlighterCore: async () => ({ codeToHtml: (code: string) => shiki.codeToHtml(code), loadLanguage: async () => undefined }),
}));
vi.mock("shiki/engine/javascript", () => ({ createJavaScriptRegexEngine: () => ({}) }));

class WatchingObserver {
  static all: WatchingObserver[] = [];
  watched = new Set<Element>();
  constructor(public report: (changes: { target: Element; isIntersecting: boolean }[]) => void) { WatchingObserver.all.push(this); }
  observe(target: Element) { this.watched.add(target); }
  unobserve(target: Element) { this.watched.delete(target); }
  disconnect() { this.watched.clear(); }
}
const idle: ((deadline?: { timeRemaining: () => number }) => void)[] = [];
const { CodeBlock } = await import("./CodeBlock");
const { highlightFence } = await import("./chat-code-highlight");
// The highlighter and the grammar are loaded once here, so each case below settles in a few promise turns.
beforeAll(async () => { await highlightFence("warm = 0", "python"); });

const SCREEN = 800;
/** Where each block's top is; a block is 60 tall. */
let tops: number[] = [];
let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };
const runIdle = async (left = 50) => {
  const next = idle.shift();
  expect(next, "an idle period was asked for").toBeDefined();
  await act(async () => { next!({ timeRemaining: () => left }); });
  await settle();
};
const blocks = () => [...host.querySelectorAll<HTMLElement>("[data-code-block]")];
const coloured = () => blocks().map((block) => block.querySelector(".shiki") !== null);
const tokenized = () => shiki.codeToHtml.mock.calls.map(([code]) => code);
const block = (code: string, key?: string) => createElement(CodeBlock, { key, code, lang: "python" });

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", WatchingObserver);
  vi.stubGlobal("requestIdleCallback", (callback: (deadline?: { timeRemaining: () => number }) => void) => { idle.push(callback); return idle.length; });
  Object.defineProperty(window, "innerHeight", { value: SCREEN, configurable: true });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const at = this.hasAttribute("data-code-block") ? blocks().indexOf(this) : -1;
    return at < 0 ? new DOMRect(0, 0, 600, SCREEN) : new DOMRect(0, tops[at] ?? 0, 600, 60);
  });
  shiki.codeToHtml.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // every block is gone: an idle period still asked for finds nothing to do
  while (idle.length) idle.shift()!({ timeRemaining: () => 50 });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("colouring code blocks away from the screen", () => {
  it("colours a block on screen at once, with no wait for an idle period", async () => {
    tops = [200];
    act(() => root.render(block("shown = 1")));
    await settle();
    expect(tokenized()).toEqual(["shown = 1"]);
    expect(coloured()).toEqual([true]);
    expect(idle).toHaveLength(0);
  });

  it("colours one far block per idle period, none before, and draws each as it is made", async () => {
    tops = [-3000, -2900];
    act(() => root.render(createElement("div", null, block("first = 1"), block("second = 2"))));
    await settle();
    expect(tokenized()).toEqual([]);
    expect(coloured()).toEqual([false, false]);
    await runIdle();
    expect(tokenized()).toEqual(["first = 1"]);
    expect(coloured()).toEqual([true, false]);
    await runIdle();
    expect(tokenized()).toEqual(["first = 1", "second = 2"]);
    expect(coloured()).toEqual([true, true]);
    expect(idle).toHaveLength(0);
  });

  it("waits for a long idle period rather than tokenizing in a short one", async () => {
    tops = [-3000];
    act(() => root.render(block("later = 1")));
    await settle();
    await runIdle(4);
    expect(tokenized()).toEqual([]);
    expect(idle, "asked again").toHaveLength(1);
    await runIdle(40);
    expect(tokenized()).toEqual(["later = 1"]);
  });

  it("colours at once a far block that comes near before its turn, and never twice", async () => {
    tops = [-3000, -2900];
    act(() => root.render(createElement("div", null, block("ahead = 1"), block("nearing = 2"))));
    await settle();
    const nearing = blocks()[1]!;
    const observer = WatchingObserver.all.find((one) => one.watched.has(nearing))!;
    act(() => observer.report([{ target: nearing, isIntersecting: true }]));
    await settle();
    expect(tokenized()).toEqual(["nearing = 2"]);
    expect(coloured()).toEqual([false, true]);
    await runIdle();
    expect(tokenized()).toEqual(["nearing = 2", "ahead = 1"]);
    expect(idle, "the block already coloured asks for no idle period").toHaveLength(0);
  });

  it("drops the turn of a block that unmounts before it", async () => {
    tops = [-3000, -2900];
    act(() => root.render(createElement("div", null, block("kept = 1", "a"), block("gone = 2", "b"))));
    await settle();
    act(() => root.render(createElement("div", null, block("kept = 1", "a"))));
    await runIdle();
    expect(idle).toHaveLength(0);
    expect(tokenized()).toEqual(["kept = 1"]);
  });
});

it("uses intersection delivery instead of measuring a newly drawn transcript block", async () => {
  host.setAttribute("data-transcript-viewport", "");
  act(() => root.render(block("arriving = 1")));
  const target = blocks()[0]!;
  expect(vi.mocked(HTMLElement.prototype.getBoundingClientRect).mock.contexts).not.toContain(target);
  const observer = WatchingObserver.all.find(one => one.watched.has(target))!;
  act(() => observer.report([{ target, isIntersecting: true }]));
  await settle();
  expect(tokenized()).toEqual(["arriving = 1"]);
  expect(coloured()).toEqual([true]);
});
