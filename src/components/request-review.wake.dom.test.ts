// @vitest-environment happy-dom
// A card whose yes covers its words (shared/wire.ts `wholeText`), when nothing scrolls and nothing changes size: what
// wakes the watch of those words (src/lib/request-review.ts watchWholeText), what an answer waits for before it
// leaves, and what the watch leaves behind. What counts as shown is in request-review.dom.test.ts.
import { act as settled, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { answersRefOf, wholeTextShown } from "@/lib/request-review";
import { InlineApproval } from "./InlineApproval";
import { pendingApprovals, PendingApprovalActions, PendingApprovalBox, PendingApprovalPanel } from "./PendingApproval";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), useStore: () => ({ dispatch: send }) }));
vi.mock("@/state/store-selector", async (original) => ({ ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => send }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));

// each case waits for the watch's last looks at a page that went still: about two seconds, more on a loaded machine
vi.setConfig({ testTimeout: 60_000 });

const TEXT = "Nimbus · Every day at 9:00 AM · Read the reports and say what changed. The end of it.";
const LONG = `Nimbus · Every day at 9:00 AM · ${"Read the reports and say what changed. ".repeat(18)}The end of it.`;
const bot = { id: "bot", name: "Nimbus" } as unknown as Bot;
let drawn = 0;
/** What a bot would do in the person's name, said whole on the card: a new card each time. */
const act = (text: string, id = `w${++drawn}`): Message => ({
  id, role: "bot", kind: "options", at: 1,
  card: {
    title: "Approval needed", subtitle: text, wholeText: text.length, options: ["Allow", "Deny"], requestId: "r1", tool: "agents__sagax_act",
    toolInput: JSON.stringify({ prompt: text, target: { routine: "Reports", does: "create" } }), botActRequest: { id: "r1" },
    ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" },
  },
} as unknown as Message);

const squash = (text: string | null) => (text ?? "").replace(/\s+/g, "");
/** What the page draws at a point, if not the card's words. */
let over: ((x: number, y: number) => Element | null) | undefined;
/** Where the card's box stands in the window. */
let top = 0;
const sheet = document.createElement("dialog");
let host: HTMLDivElement;
let root: Root;
/** What writes these words on the card, the innermost. */
const written = (text: string) => [...host.querySelectorAll<HTMLElement>("*")].filter((each) => squash(each.textContent).includes(squash(text))).at(-1) ?? null;
/** The page draws these words where it is asked, down to `foot`: under it, something else is drawn. */
const inView = (text: string, foot = Infinity) => { over = (_x, y) => (y < foot ? written(text) : sheet); };
/** The page lays the words out in `count` lines of 20, in a box that shows five of them. */
const lines = (text: string, count: number) => {
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const at = (line: number) => top + line * 20 - (written(text)?.scrollTop ?? 0);
    if (this.startContainer === this.endContainer && this.startContainer.nodeType === Node.TEXT_NODE && this.endOffset - this.startOffset === 1) return [new DOMRect(0, at(count - 1), 8, 18)] as unknown as DOMRectList;
    return Array.from({ length: count }, (_, line) => new DOMRect(0, at(line), 80, 18)) as unknown as DOMRectList;
  });
};
/** Long enough for a line to stand in sight in two frames on end. */
const frames = async () => { for (let left = 4; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What src/lib/request-review.ts has running: its listeners, observers, timers and frames, by the stack that makes them. */
const live = { listeners: new Set<string>(), observers: new Set<object>(), timers: new Set<unknown>(), frames: new Set<number>(), looks: 0 };
const running = () => ({ listeners: [...live.listeners].sort(), observers: live.observers.size, timers: live.timers.size, frames: live.frames.size });
const NOTHING = { listeners: [], observers: 0, timers: 0, frames: 0 };
const own = () => /\/lib\/request-review\.ts/.test(new Error().stack ?? "");
/** The page's own event targets: where its elements, its document and its window take their listeners from. */
let targets: EventTarget = document;
while (!Object.hasOwn(targets, "addEventListener")) targets = Object.getPrototypeOf(targets) as EventTarget;
const real = {
  add: targets.addEventListener, remove: targets.removeEventListener, windowAdd: window.addEventListener, windowRemove: window.removeEventListener,
  timeout: globalThis.setTimeout, clear: globalThis.clearTimeout, frame: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame,
  Mutation: globalThis.MutationObserver, Resize: globalThis.ResizeObserver, Intersection: globalThis.IntersectionObserver,
};
/** Each observer of the watch that tells of the card coming into the window, to call by hand: no layout here. */
let entering: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
function count() {
  const names = new WeakMap<object, number>();
  let named = 0;
  const key = (target: EventTarget, type: string, fn: unknown, options: unknown) => {
    if (!names.has(fn as object)) names.set(fn as object, named += 1);
    // the card's words are drawn in a region of their own; the answers are beside it
    const where = target === document ? "document" : target === window ? "window" : (target as Element).getAttribute?.("role") === "region" ? "card" : "answers";
    return `${where} ${type} ${Boolean(typeof options === "object" && options ? (options as AddEventListenerOptions).capture : options)} #${names.get(fn as object)}`;
  };
  targets.addEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    if (fn && own()) live.listeners.add(key(this, type, fn, options));
    return real.add.call(this, type, fn, options);
  };
  targets.removeEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    if (fn) live.listeners.delete(key(this, type, fn, options));
    return real.remove.call(this, type, fn, options);
  };
  // the window of the test page keeps functions of its own
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, fn: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    if (own()) live.listeners.add(key(window, type, fn, options));
    return real.windowAdd.call(window, type, fn, options);
  });
  vi.spyOn(window, "removeEventListener").mockImplementation((type: string, fn: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
    live.listeners.delete(key(window, type, fn, options));
    return real.windowRemove.call(window, type, fn, options);
  });
  const watched = (Base: unknown) => class extends (Base as new (...args: unknown[]) => { observe(...args: unknown[]): void; disconnect(): void }) {
    readonly mine = own();
    observe(...args: unknown[]) { if (this.mine) live.observers.add(this); return super.observe(...args); }
    disconnect() { live.observers.delete(this); return super.disconnect(); }
  };
  vi.stubGlobal("MutationObserver", watched(real.Mutation));
  vi.stubGlobal("ResizeObserver", watched(real.Resize));
  vi.stubGlobal("IntersectionObserver", watched(class {
    readonly places = new Set<unknown>();
    constructor(told: (entries: Array<{ isIntersecting: boolean; target: unknown }>) => void) {
      entering.push((entries) => told([...this.places].flatMap((target) => entries.map((entry) => ({ ...entry, target })))));
    }
    observe(place: unknown) { this.places.add(place); }
    unobserve(place: unknown) { this.places.delete(place); }
    disconnect() { this.places.clear(); }
  } as never));
  vi.stubGlobal("setTimeout", ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (!own()) return real.timeout(fn, ms, ...rest);
    const id: unknown = real.timeout(() => { live.timers.delete(id); fn(); }, ms);
    live.timers.add(id);
    return id;
  }) as never);
  vi.stubGlobal("clearTimeout", ((id: never) => { live.timers.delete(id); return real.clear(id); }) as never);
  vi.stubGlobal("requestAnimationFrame", ((fn: FrameRequestCallback) => {
    if (!own()) return real.frame(fn);
    const id = real.frame((now) => { live.frames.delete(id); live.looks += 1; fn(now); });
    live.frames.add(id);
    return id;
  }) as never);
  vi.stubGlobal("cancelAnimationFrame", ((id: number) => { live.frames.delete(id); return real.cancel(id); }) as never);
}
/** Waits until the watch has no look to come: its first ones and its last ones are over. */
const still = async () => {
  for (let tries = 20; tries; tries -= 1) {
    const was = live.looks;
    await wait(300);
    if (live.looks === was && !live.timers.size && !live.frames.size) return;
  }
  throw new Error("something still looks at the card six seconds after it was drawn");
};

beforeEach(() => {
  setLocale("en");
  over = undefined;
  top = 0;
  entering = [];
  count();
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (x: number, y: number) => over?.(x, y) ?? null });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 100; } });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return 100; } });
  // the card's box, 100 high; the row of its answers stands under it
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-approval-buttons") ? new DOMRect(0, top + 100, 100, 50) : new DOMRect(0, top, 100, 100);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  send.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  targets.addEventListener = real.add;
  targets.removeEventListener = real.remove;
  for (const each of [live.listeners, live.observers, live.timers, live.frames]) each.clear();
  Reflect.deleteProperty(document, "elementFromPoint");
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
});

const pendingOf = (message: Message) => pendingApprovals([message])[0]!;
const inline = (message: Message) => createElement(InlineApproval, { pending: pendingOf(message), threadId: "t1", bot });
const box = (message: Message) => createElement(PendingApprovalBox, { approvals: pendingApprovals([message]), threadId: "t1", botFor: () => bot, onCancelTurn: () => {} });
/** The words and the answers side by side in a host's own box, as the pinned card and the Inbox tray draw them. */
const beside = (message: Message) => createElement("div", null,
  createElement(PendingApprovalPanel, { pending: pendingOf(message), count: 1, index: 0, bot }),
  createElement(PendingApprovalActions, { pending: pendingOf(message), threadId: "t1", bot, onCancelTurn: () => {} }));
const HOSTS = [["in the chat", inline], ["over the composer", box], ["beside its answers in a host's own box", beside]] as const;
type Draw = (typeof HOSTS)[number][1];
const show = (element: ReturnType<Draw> | null) => flushSync(() => root.render(element));
const button = (answer: "allow" | "deny" | "always") => host.querySelector<HTMLButtonElement>(answer === "always" ? "[data-always-allow]" : `[data-decision='${answer}']`)!;
const press = (answer: "allow" | "deny" | "always") => flushSync(() => button(answer).click());
/** The pointer comes to an element from outside the card: the browser tells each box it enters, none of which hears of the others'. */
const enter = (element: Element) => { for (let each: Element | null = element; each && each !== host; each = each.parentElement) each.dispatchEvent(new Event("pointerenter")); };

/** A short card comes while a sheet lies over the page; the sheet is closed: no scroll, no change of size, nothing
 * written. The card stands whole in view, and nothing looks at a page that is still. */
const uncovered = async (draw: Draw, text = TEXT, count = 2) => {
  lines(text, count);
  over = () => sheet;
  const message = act(text);
  show(draw(message));
  await still();
  expect(wholeTextShown(message), "under the sheet").toBe(false);
  inView(text, 100);
  const looks = live.looks;
  await wait(400);
  expect(live.looks, "a page that is still is not looked at").toBe(looks);
  expect(running()).toMatchObject({ timers: 0, frames: 0 });
  expect(wholeTextShown(message), "nothing told that the sheet left").toBe(false);
  return message;
};

describe.each(HOSTS)("a short card, %s, once what lay over it left with no scroll", (_where, draw) => {
  it.each([
    ["the pointer comes over its answers", () => enter(button("always"))],
    ["a finger comes down on an answer", () => button("always").dispatchEvent(new Event("pointerdown", { bubbles: true }))],
    ["the keyboard's focus comes to an answer", () => button("always").dispatchEvent(new Event("focusin", { bubbles: true }))],
    ["the pointer comes over its words", () => enter(written(TEXT)!)],
    ["the keyboard's focus comes to its words", () => written(TEXT)!.dispatchEvent(new Event("focusin", { bubbles: true }))],
  ])("%s: the words are looked at, and the answer that follows says they were shown and keeps its rule", async (_how, reach) => {
    const message = await uncovered(draw);
    reach();
    await frames();
    expect(wholeTextShown(message)).toBe(true);
    press("always");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow", shown: TEXT.length, settle: expect.objectContaining({ ruleSaved: expect.anything() }) }));
  });

  it("an answer that nothing came before (a press by assistive tech, a click where the pointer already was) leaves once the lines in sight were counted, and says shown", async () => {
    const message = await uncovered(draw);
    press("always");
    expect(send, "the lines in sight wait for their two frames").not.toHaveBeenCalled();
    // while it waits, no other answer is taken
    press("always");
    press("deny");
    await frames();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow", shown: TEXT.length, settle: expect.objectContaining({ ruleSaved: expect.anything() }) }));
    expect(wholeTextShown(message)).toBe(true);
    await wait(50);
    expect(running(), "nothing is left running after the answer").toEqual(NOTHING);
  });

  it("the count is the watch's own: one frame after the answer is not enough", async () => {
    const message = await uncovered(draw);
    press("allow");
    await new Promise((done) => requestAnimationFrame(done));
    expect(send, "a line counts in two frames on end").not.toHaveBeenCalled();
    expect(wholeTextShown(message)).toBe(false);
    await frames();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: TEXT.length }));
  });

  it("a no leaves at once, and says nothing of what was shown", async () => {
    await uncovered(draw);
    press("deny");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "deny" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it("a long text answered with no scroll leaves at once and is still not said shown, whatever reached its answers", async () => {
    const message = await uncovered(draw, LONG, 20);
    enter(button("always"));
    button("always").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    button("always").dispatchEvent(new Event("focusin", { bubbles: true }));
    await frames();
    expect(wholeTextShown(message), "fifteen lines were never on screen").toBe(false);
    press("always");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    expect(send.mock.calls[0]![0].settle, "the receipt says no rule was kept").not.toHaveProperty("ruleSaved");
  });
});

describe("an answer that waits for the lines in sight", () => {
  it("is never lost: on a page whose frames do not come, it leaves a moment later and says nothing of what was shown", async () => {
    await uncovered(inline);
    vi.stubGlobal("requestAnimationFrame", (() => 0) as never);
    press("allow");
    expect(send).not.toHaveBeenCalled();
    await wait(1300);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    expect(live.timers.size, "its timer is gone").toBe(0);
  });

  it("leaves as soon as the lines in sight were counted, when they are not all of the text: two frames, and not said shown", async () => {
    const message = await uncovered(inline, LONG, 20);
    press("always");
    expect(send, "five lines stand in sight uncounted").not.toHaveBeenCalled();
    await frames();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    expect(send.mock.calls[0]![0].settle, "the receipt says no rule was kept").not.toHaveProperty("ruleSaved");
    expect(wholeTextShown(message)).toBe(false);
    await still();
    expect(running(), "nothing of the wait is left running").toMatchObject({ timers: 0, frames: 0 });
  });

  it("leaves with the card when the card goes first, and says nothing of what was shown: its second frame never came", async () => {
    await uncovered(beside);
    press("allow");
    await new Promise((done) => requestAnimationFrame(done));
    expect(send).not.toHaveBeenCalled();
    show(null);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    await wait(50);
    expect(running()).toEqual(NOTHING);
  });

  it("is measured the same way when it follows a rule saved from the card", async () => {
    lines(TEXT, 2);
    over = () => sheet;
    const base = act(TEXT);
    const message = { ...base, card: { ...base.card!, ownerRule: undefined, customRuleCandidate: { when: "Read monthly library reports", risks: [] } } } as Message;
    let saved!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { saved = resolve; })));
    show(inline(message));
    await still();
    inView(TEXT, 100);
    press("always");
    expect(send, "the rule is saved first").not.toHaveBeenCalled();
    await settled(async () => saved(new Response("{}", { headers: { "content-type": "application/json" } })));
    await frames();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: TEXT.length }));
  });

  it("does not wait on a page that is hidden: nothing is shown to anyone there", async () => {
    await uncovered(inline);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it("of a card drawn twice leaves once, when each copy was counted", async () => {
    // two copies of the card, one above the other, each with its two lines in sight once the sheet left
    const lower = (node: Node | null) => Boolean((node instanceof Element ? node : node?.parentElement)?.closest("[data-lower]"));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return new DOMRect(0, lower(this) ? 200 : 0, 100, 100); });
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      const from = lower(this.startContainer) ? 200 : 0;
      if (this.startContainer === this.endContainer && this.startContainer.nodeType === Node.TEXT_NODE && this.endOffset - this.startOffset === 1) return [new DOMRect(0, from + 20, 8, 18)] as unknown as DOMRectList;
      return [0, 1].map((line) => new DOMRect(0, from + line * 20, 80, 18)) as unknown as DOMRectList;
    });
    over = () => sheet;
    const message = act(TEXT);
    show(createElement("div", null, beside(message), createElement("div", { "data-lower": "" }, beside(message))) as never);
    await still();
    const says = (each: Element) => squash(each.textContent).includes(squash(TEXT));
    const copies = [...host.querySelectorAll<HTMLElement>("*")].filter((each) => says(each) && ![...each.children].some(says));
    expect(copies).toHaveLength(2);
    over = (_x, y) => (y < 100 ? copies[0]! : y >= 200 && y < 300 ? copies[1]! : sheet);
    flushSync(() => host.querySelectorAll<HTMLButtonElement>("[data-decision='allow']")[1]!.click());
    expect(send).not.toHaveBeenCalled();
    await frames();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: TEXT.length }));
    await wait(50);
    expect(running()).toEqual(NOTHING);
  });
});

describe("what wakes the watch of a card's words, with no scroll and no pointer", () => {
  it("the card coming into the window", async () => {
    lines(TEXT, 2);
    inView(TEXT, 100);
    // drawn below the window: none of it is read
    top = window.innerHeight + 200;
    const message = act(TEXT);
    show(inline(message));
    for (const told of entering) told([{ isIntersecting: false }]);
    await still();
    expect(wholeTextShown(message)).toBe(false);
    // what is above it folds: it stands in the window, and no scroll told
    top = 0;
    await wait(400);
    expect(wholeTextShown(message), "nothing told that it came into the window").toBe(false);
    for (const told of entering) told([{ isIntersecting: true }]);
    await frames();
    expect(wholeTextShown(message)).toBe(true);
  });

  it("its last looks: what lay over it leaves a moment after the page went still, and nothing else moves", async () => {
    lines(TEXT, 2);
    over = () => sheet;
    const message = act(TEXT);
    show(inline(message));
    await wait(300);
    expect(wholeTextShown(message)).toBe(false);
    inView(TEXT, 100);
    await still();
    expect(wholeTextShown(message), "seen at the last look, with no pointer and no scroll").toBe(true);
    expect(running(), "and nothing looks any more").toEqual(NOTHING);
  });

  it("its words written anew: the watch starts again for the new ones", async () => {
    lines(LONG, 20);
    inView(LONG, 100);
    const first = act(LONG);
    show(inline(first));
    await still();
    expect(wholeTextShown(first), "fifteen lines were never on screen").toBe(false);
    // the server writes the card anew: the same card, a few words, all of them in view
    lines(TEXT, 2);
    inView(TEXT, 100);
    const second = act(TEXT, first.id);
    show(inline(second));
    await frames();
    expect(wholeTextShown(second)).toBe(true);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: TEXT.length }));
  });
});

describe("the row of a card's answers, drawn apart from its words", () => {
  it("is heard by a watch that starts after it was drawn: the card's words written anew under a sheet", async () => {
    lines(LONG, 20);
    inView(LONG, 100);
    const first = act(LONG);
    show(inline(first));
    await still();
    lines(TEXT, 2);
    over = () => sheet;
    const second = act(TEXT, first.id);
    show(inline(second));
    await still();
    inView(TEXT, 100);
    await wait(400);
    expect(wholeTextShown(second)).toBe(false);
    button("allow").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await frames();
    expect(wholeTextShown(second)).toBe(true);
  });

  it("is heard by a watch that starts after it was drawn: a host that draws the answers before the words", async () => {
    const before = (message: Message) => createElement("div", null,
      createElement(PendingApprovalActions, { pending: pendingOf(message), threadId: "t1", bot, onCancelTurn: () => {} }),
      createElement(PendingApprovalPanel, { pending: pendingOf(message), count: 1, index: 0, bot }));
    const message = await uncovered(before as unknown as Draw);
    button("allow").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await frames();
    expect(wholeTextShown(message)).toBe(true);
  });

  it("has one ref for a card, the same at every drawing, and none for a card whose words are not watched", () => {
    const message = act(TEXT);
    expect(answersRefOf(message)).toBeTypeOf("function");
    expect(answersRefOf(message)).toBe(answersRefOf(message));
    expect(answersRefOf({ ...message, card: { ...message.card!, wholeText: undefined } } as Message)).toBeUndefined();
    expect(answersRefOf({ ...message, card: { ...message.card!, routineRequest: { version: 1, requestId: "r1", botId: "bot", threadId: "t1", createdAt: 1, operation: { action: "create", routine: {} }, reviewFirst: true, shown: "a1".repeat(32) } } } as unknown as Message), "a card read whole first keeps its own count").toBeUndefined();
  });

  it("is let go when it leaves before the card does", async () => {
    const message = await uncovered(beside, LONG, 20);
    expect(running().listeners.filter((each) => each.startsWith("answers"))).toHaveLength(3);
    show(createElement("div", null, createElement(PendingApprovalPanel, { pending: pendingOf(message), count: 1, index: 0, bot })) as never);
    expect(running().listeners.filter((each) => each.startsWith("answers"))).toEqual([]);
    expect(running().listeners.filter((each) => each.startsWith("card")), "the words are still watched").toHaveLength(3);
  });
});

describe.each(HOSTS)("what the watch of a card's words leaves behind, %s", (_where, draw) => {
  it("while the card waits unread it listens, at its words and at its answers, and nothing runs; read whole, it has nothing left, though the card still waits", async () => {
    expect(running()).toEqual(NOTHING);
    const message = await uncovered(draw);
    const waiting = running();
    expect(waiting).toMatchObject({ observers: 3, timers: 0, frames: 0 });
    expect(waiting.listeners.map((each) => each.replace(/ #\d+$/, "")).sort()).toEqual([
      "answers focusin false", "answers pointerdown false", "answers pointerenter false",
      "card focusin false", "card pointerdown false", "card pointerenter false",
      "document scroll true", "window resize false",
    ]);
    enter(button("allow"));
    await frames();
    expect(wholeTextShown(message)).toBe(true);
    await wait(50);
    expect(button("allow"), "the card still waits").not.toBeNull();
    expect(running()).toEqual(NOTHING);
  });

  it("a card that leaves unread takes all of it away", async () => {
    await uncovered(draw, LONG, 20);
    expect(running().listeners.length).toBeGreaterThan(0);
    show(null);
    expect(running()).toEqual(NOTHING);
  });

  it("an answer to a card that was not read whole leaves nothing behind once the card is gone", async () => {
    await uncovered(draw, LONG, 20);
    press("deny");
    show(null);
    await wait(50);
    expect(running()).toEqual(NOTHING);
  });
});
