// @vitest-environment happy-dom
// [D-20261221-130] a routine that will use its bot's saved logins and keys:
// the closed card offers "View the request", never Confirm; Confirm comes
// once the whole request was on screen, and sends the card's print back.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { readInChat, wholeTextShown } from "@/lib/request-review";
import { handleFloatingEvent } from "./floating-bots/floating-handle";
import { buildTray } from "./floating-bots/tray";
import { InlineApproval } from "./InlineApproval";
import { pendingApprovals, PendingApprovalBox } from "./PendingApproval";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), useStore: () => ({ dispatch: send }) }));
vi.mock("@/state/store-selector", async (original) => ({ ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => send }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));

const PRINT = "a1".repeat(32);
const TEXT = "Action: Create routine\nName: Invoices\nSchedule: Trigger: incoming email\nSaved logins and keys: once confirmed.\n\nInstructions:\nFile it.\n\nInstructions:\nA line of the instructions.";
const bot = { id: "bot", name: "Nimbus" } as unknown as Bot;
let drawn = 0;
/** A new message each time: an answered card stays answered on every surface. */
const card = (request: Record<string, unknown> = { reviewFirst: true, shown: PRINT }): Message => ({
  id: `m${++drawn}`, role: "bot", kind: "options", at: 1,
  card: {
    title: "Schedule “Invoices”?", subtitle: TEXT, options: ["Confirm", "Cancel"], requestId: "r1", tool: "schedule_routine",
    ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" },
    routineRequest: { version: 1, requestId: "r1", botId: "bot", threadId: "t1", createdAt: 1, operation: { action: "create", routine: {} }, ...request },
  },
} as unknown as Message);

/** The text's box: `total` high, `view` of it in view. */
let total = 100;
const view = 100;
/** What the page draws over the text at a height of the window, if anything. */
let over: ((x: number, y: number) => Element | null) | undefined;
const composer = document.createElement("textarea");
/** The row of answers stands under the text, wherever the text is. */
let answersTop: number | undefined;
const place = (top: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
  return this.hasAttribute("data-approval-buttons") ? new DOMRect(0, answersTop ?? top + 100, 100, 50) : new DOMRect(0, top, 100, 100);
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  total = 100;
  over = undefined;
  answersTop = undefined;
  // no layout here: the open text is hit wherever its box is, unless something is over it
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (x: number, y: number) => over?.(x, y) ?? host.querySelector("[data-request-text]") });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return view; } });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return total; } });
  place(0);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  send.mockClear();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "elementFromPoint");
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
});

const inline = (message: Message) => createElement(InlineApproval, { pending: pendingApprovals([message])[0]!, threadId: "t1", bot });
const box = (message: Message) => createElement(PendingApprovalBox, { approvals: pendingApprovals([message]), threadId: "t1", botFor: () => bot, onCancelTurn: () => {} });
const show = (element: ReturnType<typeof inline> | ReturnType<typeof box>) => flushSync(() => root.render(element));
const button = (decision: string) => host.querySelector<HTMLButtonElement>(`[data-decision='${decision}']`);
const press = (decision: string) => flushSync(() => button(decision)!.click());

describe.each([["in the chat", inline], ["over the composer", box]])("a card that gives its routine the saved logins, %s", (_where, draw) => {
  it("closed: View the request in Confirm's place, no Always allow, Cancel stays", () => {
    show(draw(card()));
    expect(button("allow")).toBeNull();
    expect(host.querySelector("[data-always-allow]")).toBeNull();
    expect(button("review")?.textContent).toBe("View the request");
    press("deny");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", behavior: "deny" }));
  });

  it("Confirm comes with the whole request on screen, and sends the card's print back", () => {
    show(draw(card()));
    press("review");
    expect(send).not.toHaveBeenCalled();
    expect(host.querySelector("[data-request-text]")?.textContent).toContain("A line of the instructions.");
    expect(button("allow")?.textContent).toBe("Confirm");
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "decideRequest", behavior: "allow", reviewedSha256: PRINT }));
  });

  it("a long request: Continue until its last line was in view", () => {
    total = 250;
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("Continue reading");
    const text = host.querySelector<HTMLElement>("[data-request-text]")!;
    press("review");
    expect(text.scrollTop).toBe(60);
    expect(button("allow")).toBeNull();
    text.scrollTop = 150;
    flushSync(() => text.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
    // closed again: the request is offered again, never Confirm
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-proposal-details] button")!.click());
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("View the request");
  });

  it("a text whose end is below the window is not read yet, though nothing in it scrolls", () => {
    const below = window.innerHeight + 200;
    place(below - 100);
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("Continue reading");
    // the page moved: the end is in the window
    place(0);
    flushSync(() => host.querySelector("[data-request-text]")!.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
  });

  it("a text whose last lines are under the composer is not read, until the page brings them out", () => {
    over = (_x, y) => y >= 70 ? composer : null;
    show(draw(card()));
    press("review");
    const text = host.querySelector<HTMLElement>("[data-request-text]")!;
    flushSync(() => text.dispatchEvent(new Event("scroll")));
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("Continue reading");
    // the scroller around the card moved, not the text
    over = undefined;
    flushSync(() => host.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
  });

  it("a last line half under another control is not read", () => {
    over = (x, y) => x > 30 && x < 70 && y > 80 ? composer : null;
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
  });

  it("nor is one whose upper half alone is covered", () => {
    over = (_x, y) => y < 80 ? composer : null;
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
  });

  it("Continue brings the covered part out first: no line goes by unseen", () => {
    total = 250;
    over = (_x, y) => y >= 70 ? composer : null;
    host.style.overflowY = "auto";
    show(draw(card()));
    press("review");
    const text = host.querySelector<HTMLElement>("[data-request-text]")!;
    press("review");
    expect(host.scrollTop).toBeGreaterThan(20);
    expect(text.scrollTop).toBe(0);
    // out from under it: the text moves on, by less than what was in sight
    over = undefined;
    press("review");
    expect(text.scrollTop).toBeGreaterThan(0);
    expect(text.scrollTop).toBeLessThan(view);
  });

  it("a text that is not drawn is not read: another copy took the card", () => {
    show(draw(card()));
    host.style.visibility = "hidden";
    press("review");
    expect(button("allow")).toBeNull();
    host.style.visibility = "";
    flushSync(() => host.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
  });

  it("keyboard and screen reader: no Confirm to reach before the end, the text and Continue can be", () => {
    total = 250;
    show(draw(card()));
    press("review");
    const names = () => [...host.querySelectorAll("button")].map((each) => each.textContent);
    expect(names()).not.toContain("Confirm");
    expect(button("review")!.disabled).toBe(false);
    const text = host.querySelector<HTMLElement>("[data-request-text]")!;
    expect(text.tabIndex).toBe(0);
    expect(text.getAttribute("role")).toBe("group");
    expect(text.getAttribute("aria-label")).toBeTruthy();
    expect(text.closest("[aria-hidden='true'], [inert]")).toBeNull();
    // the End key in the text
    text.focus();
    text.scrollTop = 150;
    flushSync(() => text.dispatchEvent(new Event("scroll")));
    expect(names()).toContain("Confirm");
    expect(document.activeElement).toBe(text);
  });

  it("a card drawn again starts closed", () => {
    show(draw(card()));
    press("review");
    expect(button("allow")).not.toBeNull();
    show(createElement("div") as never);
    show(draw(card()));
    expect(button("allow")).toBeNull();
  });

  it("every other routine card keeps Confirm, closed too", () => {
    show(draw(card({ shown: PRINT })));
    expect(button("review")).toBeNull();
    press("allow");
    expect(send.mock.calls[0]![0].reviewedSha256).toBeUndefined();
  });
});

it("a last line behind the row of answers is not read, though the pointer still finds the text there", () => {
  // over the composer the row is held at the card's foot, on a ground that takes no pointer below it
  for (const top of [70, 85, 100]) {
    answersTop = top;
    show(inline(card()));
    press("review");
    expect(button("allow") === null, String(top)).toBe(top < 100);
    show(createElement("div") as never);
  }
});

it("over the composer, Page Down and Space move the card by what is above the answers, and other keys are left alone", () => {
  show(createElement("div", { "data-approval-fallback": "" }, createElement("div", { style: { overflowY: "auto" } }, inline(card()))) as never);
  answersTop = 90;
  press("review");
  const text = host.querySelector<HTMLElement>("[data-request-text]")!;
  const box = host.querySelector<HTMLElement>("[data-approval-fallback] > div")!;
  const key = (init: KeyboardEventInit) => { const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); text.dispatchEvent(event); return event.defaultPrevented; };
  for (const init of [{ key: "ArrowDown" }, { key: "End" }, { key: " ", shiftKey: true }, { key: "PageDown", ctrlKey: true }]) expect(key(init), JSON.stringify(init)).toBe(false);
  expect(box.scrollTop).toBe(0);
  for (const name of ["PageDown", " "]) {
    const was = box.scrollTop;
    expect(key({ key: name }), name).toBe(true);
    // never by more than what is in sight
    expect(box.scrollTop - was).toBeGreaterThan(0);
    expect(box.scrollTop - was).toBeLessThan(90);
  }
  // a button inside the card keeps its own Space
  expect(button("review")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))).toBe(true);
});

it("the browser's larger text scales the page: Continue and Page Down move by what is in sight, in the scroller's own pixels", () => {
  // 100 window pixels are 80 of the box's own at the largest text size
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 80; } });
  try {
    total = 1000;
    show(inline(card()));
    press("review");
    press("review");
    expect(host.querySelector<HTMLElement>("[data-request-text]")!.scrollTop).toBe(44);
    show(createElement("div", { "data-approval-fallback": "" }, createElement("div", { style: { overflowY: "auto" } }, inline(card()))) as never);
    press("review");
    const floating = host.querySelector<HTMLElement>("[data-approval-fallback] > div")!;
    floating.scrollTop = 0;
    host.querySelector("[data-request-text]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    expect(floating.scrollTop).toBe(40);
  } finally {
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  }
});

it("in the thread, a last line in the fade over the composer is not read", () => {
  let fade = 80;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-chat-edge-fade") ? new DOMRect(0, fade, 100, 60) : new DOMRect(0, this.hasAttribute("data-approval-buttons") ? 100 : 0, 100, 100);
  });
  show(createElement("div", { "data-approval-column": "" }, inline(card()),
    createElement("div", { "data-composer-dock": "" }, createElement("div", { "data-chat-edge-fade": "bottom" }))) as never);
  // the conversation is told while the request is open: its jump button makes room (styles.css, #10180)
  const told = () => host.querySelector("[data-approval-column]")!.hasAttribute("data-request-open");
  expect(told()).toBe(false);
  press("review");
  expect(told()).toBe(true);
  expect(button("allow")).toBeNull();
  fade = 120;
  flushSync(() => host.dispatchEvent(new Event("scroll")));
  expect(button("allow")).not.toBeNull();
});

it("in the thread, Confirm waits for every line: one that went by unseen, first ones included, is brought back", async () => {
  // twenty lines of 20 in a box of 100, which `hidden` covers from the top
  let hidden = 0;
  total = 400;
  const text = () => host.querySelector<HTMLElement>("[data-request-text]")!;
  over = (_x, y) => y < hidden ? composer : null;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (x: number, y: number) => y > 100 ? composer : over?.(x, y) ?? text() });
  const rects = vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
    Array.from({ length: 20 }, (_, line) => new DOMRect(0, line * 20 - text().scrollTop, 80, 18)) as unknown as DOMRectList);
  /** Long enough for a line to stand in sight in two frames on end. */
  const frames = async () => { for (let left = 4; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };
  const moveTo = (top: number) => { text().scrollTop = top; flushSync(() => text().dispatchEvent(new Event("scroll"))); };
  const scrollTo = async (top: number) => { moveTo(top); await frames(); };
  show(inline(card()));
  press("review");
  await frames();
  // to the end at once: the lines in between went by
  await scrollTo(300);
  expect(button("allow")).toBeNull();
  await scrollTo(100);
  expect(button("allow")).toBeNull();
  await scrollTo(200);
  expect(button("allow")).toBeNull();
  await scrollTo(300);
  expect(button("allow")).not.toBeNull();

  // a place the page leaves after one frame shows nothing
  show(createElement("div") as never);
  show(inline(card()));
  press("review");
  await frames();
  await scrollTo(100);
  moveTo(200);
  await new Promise((done) => requestAnimationFrame(done));
  await scrollTo(300);
  expect(button("allow")).toBeNull();
  await scrollTo(200);
  await scrollTo(300);
  expect(button("allow")).not.toBeNull();

  // the first line is half under the header when the request opens
  show(createElement("div") as never);
  hidden = 10;
  show(inline(card()));
  press("review");
  await frames();
  for (const top of [80, 160, 240, 300]) await scrollTo(top);
  expect(button("allow")).toBeNull();
  hidden = 0;
  press("review");
  expect(text().scrollTop).toBeLessThanOrEqual(0);
  // happy-dom tells no scroll of its own
  await scrollTo(0);
  expect(button("allow")).toBeNull();
  await scrollTo(300);
  expect(button("allow")).not.toBeNull();

  // laid out again with only its end left to read: read again
  show(createElement("div") as never);
  show(inline(card()));
  press("review");
  await frames();
  for (const top of [80, 160, 220]) await scrollTo(top);
  rects.mockImplementation(() => Array.from({ length: 21 }, (_, line) => new DOMRect(0, line * 19 - text().scrollTop, 80, 16)) as unknown as DOMRectList);
  await scrollTo(300);
  expect(button("allow")).toBeNull();
});

// A card can be both: read whole first, and its yes covers its words (server/routines/routine-requests.ts sets
// `reviewFirst` and `wholeText` each on its own). Its lines keep the rule of two frames on end [D-20261221-130].
const both = (): Message => { const { card: one, ...row } = card(); return { ...row, card: { ...one, wholeText: TEXT.length } } as unknown as Message; };

describe.each([["read whole first", () => card()], ["read whole first, and its yes covers its words", both]])("a card %s", (_what, make) => {
  it.each([["in the chat", inline], ["over the composer", box]])("%s: a place the page leaves after one frame shows nothing", async (_where, draw) => {
    total = 400;
    const text = () => host.querySelector<HTMLElement>("[data-request-text]")!;
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (_x: number, y: number) => y > 100 ? composer : text() });
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
      Array.from({ length: 20 }, (_, line) => new DOMRect(0, line * 20 - text().scrollTop, 80, 18)) as unknown as DOMRectList);
    const frames = async () => { for (let left = 4; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };
    const moveTo = (top: number) => { text().scrollTop = top; flushSync(() => text().dispatchEvent(new Event("scroll"))); };
    const scrollTo = async (top: number) => { moveTo(top); await frames(); };
    const message = make();
    show(draw(message));
    press("review");
    await frames();
    await scrollTo(100);
    // lines 10 to 14 are in the box for one frame only
    moveTo(200);
    await new Promise((done) => requestAnimationFrame(done));
    await scrollTo(300);
    expect(button("allow"), "Confirm, though five lines stood one frame only").toBeNull();
    // open and not read to its end: nothing may say it was shown
    expect(wholeTextShown(message)).toBe(false);
    await scrollTo(200);
    await scrollTo(300);
    expect(button("allow")).not.toBeNull();
    expect(wholeTextShown(message)).toBe(true);
    // read whole, its yes says so and sends the card's print back
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", reviewedSha256: PRINT }));
    expect(send.mock.calls[0]![0].shown).toBe(message.card!.wholeText);
  });
});

/** Lines of 18 every 20, from the top of a text that scrolls in its own box and moves with `host`. */
const drawLines = (count: number, height = 18, step = 20) => {
  const text = () => host.querySelector<HTMLElement>("[data-request-text]")!;
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
    Array.from({ length: count }, (_, line) => new DOMRect(0, line * step - Math.max(0, text().scrollTop) - host.scrollTop, 80, height)) as unknown as DOMRectList);
  return text;
};
const settled = () => new Promise((done) => setTimeout(done, 450));

it.each([
  ["the lower half of a line", (_x: number, y: number) => y > 30 && y < 39],
  ["the upper half of a line", (_x: number, y: number) => y > 20 && y < 27],
  ["the first words of a line", (x: number, y: number) => x < 30 && y > 20 && y < 39],
  ["the last words of a line", (x: number, y: number) => x > 70 && y > 20 && y < 39],
])("%s under something is not read; once that leaves, Confirm comes with no scroll and no press", async (_what, covered) => {
  drawLines(5);
  over = (x, y) => covered(x, y) ? composer : null;
  show(inline(card()));
  press("review");
  await settled();
  expect(button("allow")).toBeNull();
  over = undefined;
  await settled();
  expect(button("allow")).not.toBeNull();
});

it("a last line whose foot is under the edge of its own box is not read, but for a pixel, which hides no letter", async () => {
  answersTop = 130;
  drawLines(5, 21.5);
  show(inline(card()));
  press("review");
  await settled();
  expect(button("allow")).toBeNull();
  drawLines(5, 20.8);
  await settled();
  expect(button("allow")).not.toBeNull();
});

it("Continue pressed as soon as the request opens already moves past what is in sight", () => {
  total = 400;
  const text = drawLines(20);
  show(inline(card()));
  press("review");
  press("review");
  expect(text().scrollTop).toBeGreaterThan(40);
});

it("in the thread, Continue brings first lines out from above the window by moving the conversation back", () => {
  drawLines(5);
  host.style.overflowY = "auto";
  host.scrollTop = 40;
  show(inline(card()));
  press("review");
  press("review");
  expect(host.scrollTop).toBeLessThanOrEqual(1);
});

it("at the largest text size a taller line is still a line: Continue moves to the next one", () => {
  // 100 window pixels are 80 of the box's own
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 80; } });
  try {
    total = 400;
    const text = drawLines(10, 36, 40);
    show(inline(card()));
    press("review");
    press("review");
    expect(text().scrollTop).toBe(64);
  } finally {
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  }
});

it("each field is its own block and the instructions theirs: a label inside the instructions stays inside", () => {
  show(inline(card()));
  press("review");
  expect([...host.querySelectorAll("[data-request-field]")].map((field) => field.textContent)).toEqual([
    "Action: Create routine", "Name: Invoices", "Schedule: Trigger: incoming email", "Saved logins and keys: once confirmed.",
  ]);
  expect(host.querySelector("[data-request-instructions]")?.textContent).toBe("File it.\n\nInstructions:\nA line of the instructions.");
});

it("the desktop mascot's tray says the card is read in the app", () => {
  const approval = { threadId: "t1", requestId: "r1", tool: "schedule_routine", detail: "x" };
  const build = (review: boolean) => buildTray({ botId: "bot", list: null, approvals: [{ ...approval, readInChat: () => review }], loading: false, now: 0, title: (tool) => tool });
  expect(build(true).tray.items[0]).toMatchObject({ kind: "approval", review: true });
  expect(build(true).targets.get("a0")).toMatchObject({ review: true });
  expect(build(false).tray.items[0]).not.toHaveProperty("review");
});

// a card whose words become the person's with their yes (OptionCardData.wholeText): the whole of it is drawn on the
// card, with no press, and the answer says it was shown once every line of it was on screen; a small place that shows
// less opens the chat
describe("a card that says how much of its text a yes covers", () => {
  const squash = (text: string | null) => (text ?? "").replace(/\s+/g, "");
  /** What writes these words on the card, the innermost. */
  const written = (text: string) => [...host.querySelectorAll<HTMLElement>("*")].filter((each) => squash(each.textContent).includes(squash(text))).at(-1) ?? null;
  /** The page draws these words where it is asked, down to `foot`: under it, something else is drawn. */
  const inView = (text: string, foot = Infinity) => { over = (_x, y) => (y < foot ? written(text) : composer); };
  /** Long enough for a line to stand in sight in two frames on end. */
  const frames = async () => { for (let left = 4; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };

  const said = (text: string, more: Record<string, unknown> = {}) => {
    const { card: one, ...row } = card({ shown: PRINT });
    return { ...row, card: { ...one, subtitle: text, wholeText: text.length, ...more } } as unknown as Message;
  };
  const LONG = `Action: Create routine\nName: Reports\n\nInstructions:\n${"Read the reports and say what changed. ".repeat(18)}The end of it.`;
  const act = (text: string) => said(text, { tool: "agents__sagax_act", toolInput: JSON.stringify({ prompt: text, target: { routine: "Reports", does: "create" } }), routineRequest: undefined, botActRequest: { id: "r1" } });

  it.each([["in the chat", inline], ["over the composer", box]])("%s: the text whole from the start, one press, and the answer says it was shown", (_where, draw) => {
    inView(LONG);
    show(draw(said(LONG)));
    expect(host.querySelector("[data-proposal-details='open'] pre")?.textContent).toBe(LONG);
    expect(host.querySelector("[data-proposal-details='open'] pre")?.className, "no part of it scrolled out of sight").not.toMatch(/max-h|overflow/);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: LONG.length }));
    send.mockClear();
    inView("Nimbus · Tidy up. The end of it.");
    show(draw(act("Nimbus · Tidy up. The end of it.")));
    expect(host.textContent).toContain("The end of it.");
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: 32 }));
    // any other card is as it was: folded, and its answer says nothing of it
    send.mockClear();
    show(draw(said(LONG, { wholeText: undefined })));
    expect(host.querySelector("[data-proposal-details='closed']")).not.toBeNull();
    press("allow");
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    // a no never says it, though all of it was on screen
    show(createElement("div") as never);
    const refused = said(LONG);
    inView(LONG);
    show(draw(refused));
    expect(wholeTextShown(refused)).toBe(true);
    press("deny");
    expect(send.mock.calls.at(-1)![0]).toMatchObject({ behavior: "deny" });
    expect(send.mock.calls.at(-1)![0]).not.toHaveProperty("shown");
  });

  it.each([["in the chat", inline], ["over the composer", box]])("%s: a text longer than what is in view, answered with no scroll, is not said shown; read to its end, it is", async (_where, draw) => {
    // twenty lines of 20, five of them in view at a time: the rest is under what the page draws from 100 down
    let scrolled = 0;
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
      Array.from({ length: 20 }, (_, line) => new DOMRect(0, line * 20 - scrolled, 80, 18)) as unknown as DOMRectList);
    const scrollTo = async (top: number) => { scrolled = top; document.dispatchEvent(new Event("scroll")); await frames(); };
    inView(LONG, 100);
    show(draw(said(LONG)));
    await frames();
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow" }));
    expect(send.mock.calls[0]![0], "its end was never on screen").not.toHaveProperty("shown");
    // to its end at once: the lines in between went by
    send.mockClear();
    show(draw(said(LONG)));
    await frames();
    await scrollTo(300);
    press("allow");
    expect(send.mock.calls[0]![0], "the lines in between were never on screen").not.toHaveProperty("shown");
    // a screen at a time, to its end: another card, drawn at its first line
    send.mockClear();
    scrolled = 0;
    show(draw(said(LONG)));
    await frames();
    for (const top of [80, 160, 240, 300]) await scrollTo(top);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: LONG.length }));
  });

  it.each([["in the chat", inline], ["over the composer", box]])("%s: folded before its end was on screen, it is not said shown, and no \"always\" is said kept", async (_where, draw) => {
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
      Array.from({ length: 20 }, (_, line) => new DOMRect(0, line * 20, 80, 18)) as unknown as DOMRectList);
    inView(LONG, 100);
    show(draw(said(LONG)));
    await frames();
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-proposal-details] > button")!.click());
    expect(host.querySelector("[data-proposal-details='closed']")).not.toBeNull();
    // what is left of the card is all in view
    over = (_x, _y) => host.querySelector("[data-proposal-summary]");
    document.dispatchEvent(new Event("scroll"));
    await frames();
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-always-allow]")!.click());
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    expect(send.mock.calls[0]![0].settle, "the receipt says no rule was kept").not.toHaveProperty("ruleSaved");
    // drawn again and read whole, the same answer says it and its receipt names the rule
    send.mockClear();
    show(createElement("div") as never);
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
      Array.from({ length: 4 }, (_, line) => new DOMRect(0, line * 20, 80, 18)) as unknown as DOMRectList);
    inView(LONG, 100);
    show(draw(said(LONG)));
    await frames();
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-always-allow]")!.click());
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", rule: "allow", shown: LONG.length, settle: expect.objectContaining({ ruleSaved: expect.anything() }) }));
  });

  it("a text cut short on its line is not said shown, though its one line is in view", async () => {
    const text = "Nimbus · Every day at 9:00 AM · Read the reports and say what changed. The end of it.";
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => [new DOMRect(0, 0, 400, 18)] as unknown as DOMRectList);
    const cut = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ visibility: "visible", display: "block", overflowX: "hidden", overflowY: "hidden" } as CSSStyleDeclaration);
    inView(text);
    show(inline(act(text)));
    await frames();
    press("allow");
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
    send.mockClear();
    cut.mockReturnValue(100);
    show(inline(act(text)));
    await frames();
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: text.length }));
  });

  /** The page lays the words out in `count` lines of 20, in a box that shows five of them and scrolls the rest, and
   * draws something else from 100 down. Counts how often all the lines are read, apart from a look at one letter. */
  const lines = (text: string, count = 20) => {
    const holder = () => written(text)!;
    let readings = 0;
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      const top = (line: number) => line * 20 - (written(text)?.scrollTop ?? 0);
      if (this.startContainer === this.endContainer && this.startContainer.nodeType === Node.TEXT_NODE && this.endOffset - this.startOffset === 1) return [new DOMRect(0, top(count - 1), 8, 18)] as unknown as DOMRectList;
      readings += 1;
      return Array.from({ length: count }, (_, line) => new DOMRect(0, top(line), 80, 18)) as unknown as DOMRectList;
    });
    inView(text, 100);
    const moveTo = (top: number) => { holder().scrollTop = top; holder().dispatchEvent(new Event("scroll", { bubbles: true })); };
    return { readings: () => readings, moveTo, scrollTo: async (top: number) => { moveTo(top); await frames(); } };
  };
  const OTHER = `Action: Create routine\nName: Bills\n\nInstructions:\n${"File the bills and say what is owed. ".repeat(18)}Its last words.`;

  it("all of it on screen but its last line is not said shown", async () => {
    const { scrollTo } = lines(LONG);
    const message = said(LONG);
    show(inline(message));
    await frames();
    // line 19 stays under what the page draws from 100 down
    for (const top of [80, 160, 240, 280]) await scrollTo(top);
    expect(wholeTextShown(message)).toBe(false);
    press("allow");
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it("a place the page leaves after one frame shows nothing of these words either: a line counts in two frames on end", async () => {
    const { moveTo, scrollTo } = lines(LONG);
    const message = said(LONG);
    show(inline(message));
    await frames();
    await scrollTo(100);
    // lines 10 to 14 are in the box for one frame only
    moveTo(200);
    await new Promise((done) => requestAnimationFrame(done));
    await scrollTo(300);
    expect(wholeTextShown(message), "five lines stood one frame only").toBe(false);
    await scrollTo(200);
    expect(wholeTextShown(message)).toBe(true);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: LONG.length }));
  });

  it("a copy that is not drawn shows nothing, though the page lays its lines out in the window", async () => {
    lines(LONG, 4);
    const message = said(LONG);
    host.style.visibility = "hidden";
    show(inline(message));
    await frames();
    document.dispatchEvent(new Event("scroll"));
    await frames();
    expect(wholeTextShown(message)).toBe(false);
    // drawn again: read as any other, and what stood there unseen counted for nothing
    host.style.visibility = "";
    document.dispatchEvent(new Event("scroll"));
    await new Promise((done) => requestAnimationFrame(done));
    expect(wholeTextShown(message), "one frame in sight only").toBe(false);
    await frames();
    expect(wholeTextShown(message)).toBe(true);
  });

  it("words written in a run of text, which has no box of its own, are read in the box that run is written in", async () => {
    const text = "Nimbus · Every day at 9:00 AM · Read the reports and say what changed. The end of it.";
    // as a page may lay it out: the words in a run of text, inside a box that draws none of its own
    const real = window.getComputedStyle.bind(window);
    const displayOf = (element: Element) => (element === written(text) ? "inline" : element === written(text)?.parentElement ? "contents" : undefined);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element, pseudo?: string | null) => {
      const style = real(element, pseudo);
      const display = displayOf(element);
      return display ? new Proxy(style, { get: (target, key) => (key === "display" ? display : Reflect.get(target, key, target)) }) : style;
    });
    // neither has a height of its own
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return displayOf(this) ? 0 : view; } });
    lines(text, 2);
    const message = act(text);
    show(inline(message));
    expect(written(text)!.clientHeight).toBe(0);
    await frames();
    expect(wholeTextShown(message)).toBe(true);
  });

  it("the same card with other words is not said shown for the ones that were on screen", async () => {
    lines(LONG, 4);
    const first = said(LONG);
    show(inline(first));
    await frames();
    expect(wholeTextShown(first)).toBe(true);
    // the server writes the card anew: same card, other words, longer than what is in view
    lines(OTHER);
    const second = { ...first, card: { ...first.card!, subtitle: OTHER, wholeText: OTHER.length } } as Message;
    show(inline(second));
    await frames();
    expect(wholeTextShown(second)).toBe(false);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow" }));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it.each([["in the chat", inline], ["over the composer", box]])("%s: another card drawn in the place of one that was read starts unread", async (_where, draw) => {
    const { scrollTo } = lines(LONG);
    const first = said(LONG);
    show(draw(first));
    await frames();
    for (const top of [80, 160, 240, 300]) await scrollTo(top);
    expect(wholeTextShown(first)).toBe(true);
    // as long, in the same box, left where the first one was read to: only its last lines are in view
    lines(OTHER);
    const second = said(OTHER);
    show(draw(second));
    await frames();
    expect(wholeTextShown(second)).toBe(false);
    press("allow");
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it("on a page that lays out no line, words that go on below their box are not said shown", () => {
    total = 250;
    const message = said(LONG);
    inView(LONG);
    show(inline(message));
    expect(wholeTextShown(message)).toBe(false);
    press("allow");
    expect(send.mock.calls[0]![0]).not.toHaveProperty("shown");
  });

  it("a card read whole stays read while others are read after it", () => {
    const cards = Array.from({ length: 3 }, () => said(LONG));
    inView(LONG);
    for (const each of cards) {
      show(inline(each));
      expect(wholeTextShown(each)).toBe(true);
      show(createElement("div") as never);
    }
    expect(cards.map((each) => wholeTextShown(each))).toEqual([true, true, true]);
    // answered much later, it is still one that was read
    show(createElement("div", { style: { visibility: "hidden" } }, inline(cards[0]!)) as never);
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: "allow", shown: LONG.length }));
  });

  it("only a card whose yes covers its words is watched for them: no other card, and none that is read whole first", () => {
    const listened = vi.spyOn(document, "addEventListener");
    const watches = () => listened.mock.calls.filter(([type]) => type === "scroll").length;
    const drawn = (message: Message) => { show(inline(message)); show(createElement("div") as never); return watches(); };
    inView(LONG);
    // a proposal and what a bot would do, neither covered by its yes; a card that is read whole first, closed
    expect(drawn(said(LONG, { wholeText: undefined }))).toBe(0);
    expect(drawn({ ...act(LONG), card: { ...act(LONG).card!, wholeText: undefined } } as Message)).toBe(0);
    expect(drawn(both())).toBe(0);
    expect(drawn(said(LONG))).toBe(1);
  });

  // [M-20261222-086] what the watch costs: nothing while the page is still, one reading of the lines for a copy
  it("its lines are read once for a copy, never out of the window, and nothing looks at them while the page is still", async () => {
    const { readings, scrollTo } = lines(LONG);
    const elsewhere = async () => { for (let times = 5; times; times -= 1) { document.dispatchEvent(new Event("scroll")); await frames(); } };
    // below the window: the conversation scrolls, and no line is read
    place(window.innerHeight + 200);
    const message = said(LONG);
    show(inline(message));
    await frames();
    await elsewhere();
    expect(readings()).toBe(0);
    // in the window: read once, then followed where they go
    const looks = place(0);
    document.dispatchEvent(new Event("scroll"));
    await frames();
    expect(readings()).toBe(1);
    for (const top of [40, 80, 120]) await scrollTo(top);
    await elsewhere();
    expect(readings()).toBe(1);
    expect(wholeTextShown(message)).toBe(false);
    // the page is still: after its last looks, none
    const still = async () => {
      for (let tries = 12; tries; tries -= 1) {
        const was = looks.mock.calls.length;
        await new Promise((done) => setTimeout(done, 450));
        if (looks.mock.calls.length === was) return true;
      }
      return false;
    };
    expect(await still(), "something still looks at the card five seconds after the last scroll").toBe(true);
    // and it is still followed: read to its end, it is said shown, with no reading more
    for (const top of [160, 240, 300]) await scrollTo(top);
    expect(wholeTextShown(message)).toBe(true);
    expect(readings()).toBe(1);
  });

  it("the mascot's tray allows it only when its row says all of it, and then draws it whole", () => {
    const tray = (message: Message, similar = 0) => {
      const { card: one } = message;
      const row = (index: number) => ({ threadId: "t1", requestId: `r${index}`, tool: "act", detail: one!.subtitle, message: { ...message, id: `${message.id}-${index}` }, readInChat: (shows: string) => readInChat(one, shows), ...(one!.wholeText === undefined ? {} : { wholeText: one!.wholeText }) });
      const { tray: drawnTray, targets } = buildTray({ botId: "bot", list: null, approvals: Array.from({ length: similar + 1 }, (_, index) => row(index)), loading: false, now: 0, title: (tool) => tool });
      return [drawnTray.items[0], targets.get("a0")] as const;
    };
    const short = "Nimbus · Every day at 9:00 AM · Read the reports\nand say what changed.";
    const [row, target] = tray(act(short));
    expect(row).toMatchObject({ detail: "Nimbus · Every day at 9:00 AM · Read the reports and say what changed.", whole: true });
    expect(row).not.toHaveProperty("review");
    expect(target).toMatchObject({ shown: short.length });
    for (const long of [act("x".repeat(141)), act(LONG), said(LONG)]) {
      const [cut, opens] = tray(long);
      expect(cut).toMatchObject({ review: true });
      expect([cut, opens].some((one) => one && ("whole" in one || "shown" in one))).toBe(false);
    }
    expect(tray(act("x".repeat(140)))[0]).toMatchObject({ whole: true });
    // room given to the folded repeats is room its text loses
    expect(tray(act("x".repeat(139)), 1)[0]).toMatchObject({ review: true });
    // a card that covers no words is allowed there as before, however long
    const [plain] = tray(said(LONG, { wholeText: undefined }));
    expect(plain).not.toHaveProperty("review");
    expect(plain).not.toHaveProperty("whole");
  });

  it("the tray's answer says it was shown; a row that opens the chat answers nothing", () => {
    const dispatch = vi.fn();
    const deps = (target: Record<string, unknown>) => ({ stateRef: { current: { bots: [bot], groups: [], selectedId: "bot" } }, showThreadsRef: { current: true }, dispatch, trayFor: "bot", trayTargets: { current: new Map([["a0", { kind: "approval", botId: "bot", threadId: "t1", requestId: "r1", ...target }]]) }, setTrayFor: vi.fn(), setCue: vi.fn() }) as unknown as Parameters<typeof handleFloatingEvent>[2];
    const answers = () => dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "decideRequest");
    handleFloatingEvent("bot", { type: "work", action: "allow", id: "a0" }, deps({ shown: 70 }));
    handleFloatingEvent("bot", { type: "work", action: "stop", id: "a0" }, deps({ shown: 70 }));
    handleFloatingEvent("bot", { type: "work", action: "allow", id: "a0" }, deps({}));
    expect(answers().map(({ behavior, shown }) => [behavior, shown])).toEqual([["allow", 70], ["deny", undefined], ["allow", undefined]]);
    dispatch.mockClear();
    handleFloatingEvent("bot", { type: "work", action: "allow", id: "a0" }, deps({ review: true }));
    expect(answers()).toEqual([]);
    expect(dispatch).toHaveBeenCalled();
  });

  it("a call never allows it by voice, whatever its length", () => {
    expect([readInChat(act("Nimbus · Tidy up.").card), readInChat(said(LONG, { wholeText: undefined }).card)]).toEqual([true, false]);
    for (const file of ["voice-mode/useLiveCallEngineTurns.ts", "GroupCallView.tsx-parts/useGroupCallTurnEffects.ts"]) expect(readFileSync(`src/components/${file}`, "utf8")).toContain("review: readInChat(approval.message.card)");
  });
});
