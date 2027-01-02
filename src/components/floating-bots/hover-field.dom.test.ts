// @vitest-environment happy-dom
// The floating mascot without its column of buttons (#11704): the prompt field
// under the pointer, what waits in words then as a count, and the card both open.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingBotView } from "./FloatingBotView";
import { keepRectIn } from "./FloatingBotWindow";
import { HOVER_IN_MS, HOVER_OUT_MS, SCROLL_END_MS } from "./hover-controls";
import { ANNOUNCE_MS } from "./MascotWaiting";
import { HIT_CIRCLE, MASCOT_STAGE } from "./stage-size";
import { mascotFields, type FloatingEvent, type FloatingSnapshot } from "./protocol";
import { FIELD_LINE } from "./ReplyBubble";

const field = { label: "Message to Orion", placeholder: "Ask Orion…", send: "Send" };
const balloon: FloatingSnapshot["balloon"] = { kind: "chat", text: "Hi", streaming: false, truncated: false, open: "Open", close: "Close", input: field };
const tray: FloatingSnapshot["tray"] = { loading: false, items: [{ id: "a0", kind: "approval", title: "Needs you: email", detail: "", canStop: true, canOpen: true }] };
const rest = {
  v: 1, id: "bot_a", name: "Orion", label: "Orion", color: "green", skin: "none", avatar: null, pose: "idle", reduced: false, retro: false,
  sparkle: 0, locale: "en", menu: [], balloon: null, field, ...mascotFields({ hints: { mood: "", working: "", call: "Call Orion" } }), mascot: { character: "crab", skins: { crab: "plain" } },
} as FloatingSnapshot;

let host: HTMLElement;
let root: Root;
let now: FloatingSnapshot;
let events: FloatingEvent[];
const mover = { coords: "screen" as const, moveBy: vi.fn(), moved: vi.fn() };
const interactive = vi.fn();
const wantsKeyboard = vi.fn();
const one = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const stage = () => one(".fb-stage")!;
const badge = () => one<HTMLButtonElement>("[data-mascot-badge]");
const input = () => one<HTMLTextAreaElement>("textarea.fb-reply-field")!;
const out = () => Boolean(one("[data-peek][data-shown]"));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** The app's side, as floating-handle.ts answers what these tests press. */
function brain(event: FloatingEvent) {
  events.push(event);
  if (event.type === "click") now = { ...now, balloon: now.balloon ? null : balloon, tray: null };
  else if (event.type === "dismiss") now = { ...now, balloon: null };
  else if (event.type === "send") now = { ...now, balloon };
  else if (event.type === "tray") now = { ...now, tray: event.open ? tray : null, ...(event.open ? { balloon: null } : {}) };
  else return;
  draw();
}
let fieldLines: number | undefined;
const draw = () => root.render(createElement(FloatingBotView, { snapshot: now, onEvent: brain, mover, interactive, wantsKeyboard, fieldLines }));
const show = (change: Partial<FloatingSnapshot>) => act(async () => { now = { ...now, ...change }; draw(); });
async function pointer(target: Element, type: string, more: PointerEventInit = {}) {
  await act(async () => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 60, clientY: 60, pointerId: 1, pointerType: "mouse", button: 0, ...more }));
  });
}
const art = () => one(".fb-art")!;
const pill = () => one("[data-reply-pill]")!;
const enter = async () => { await pointer(art(), "pointermove"); await wait(HOVER_IN_MS + 10); };
/** React hears the pointer leave through the bubbling pointerout. */
const leave = (target: Element) => pointer(target, "pointerout", { relatedTarget: document.body });
const press = async (more: PointerEventInit = {}) => { await pointer(art(), "pointerdown", more); await pointer(art(), "pointerup", more); };
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), text);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (target: Element, name: string) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const spy of [mover.moveBy, mover.moved, interactive, wantsKeyboard]) spy.mockClear();
  document.elementFromPoint = () => host.querySelector(".fb-body svg path, .fb-body svg g, .fb-body img");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  events = [];
  now = rest;
  fieldLines = undefined;
  await act(async () => draw());
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the prompt field under the pointer", () => {
  it("is the only thing the pointer brings out: no column of buttons, nothing at rest", async () => {
    expect(out()).toBe(false);
    expect(badge()).toBeNull();
    await enter();
    expect(out()).toBe(true);
    expect(one(".fb-controls, [role=toolbar]")).toBeNull();
    expect([...pill().querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Call Orion", "Activity"]);
    expect(input().placeholder).toBe("Ask Orion…");
  });

  it("waits a moment before it comes, and leaves the pointer time to reach it", async () => {
    await pointer(art(), "pointermove");
    await wait(HOVER_IN_MS - 20);
    expect(out()).toBe(false);
    await wait(30);
    expect(out()).toBe(true);
    await leave(art());
    await wait(HOVER_OUT_MS - 50);
    expect(out()).toBe(true);
    await pointer(pill(), "pointerover");
    await wait(HOVER_OUT_MS * 3);
    expect(out()).toBe(true);
    expect(interactive).toHaveBeenLastCalledWith(true);
    await leave(pill());
    expect(interactive).toHaveBeenLastCalledWith(false);
    await wait(HOVER_OUT_MS + 10);
    expect(out()).toBe(false);
    expect(one("[data-peek]")!.hasAttribute("inert")).toBe(true);
  });

  it("stays while it has the focus or holds text, and Escape puts it away", async () => {
    await enter();
    await act(async () => input().focus());
    expect(wantsKeyboard).toHaveBeenLastCalledWith(true);
    await leave(art());
    await wait(HOVER_OUT_MS * 3);
    expect(out()).toBe(true);
    await type("hello");
    await act(async () => input().blur());
    expect(wantsKeyboard).toHaveBeenLastCalledWith(false);
    await wait(HOVER_OUT_MS * 3);
    expect(out()).toBe(true);
    await act(async () => input().focus());
    await key(input(), "Escape");
    await wait(10);
    expect(out()).toBe(false);
    expect(input().value).toBe("");
  });

  it("put away under the pointer, it comes back only after the pointer left", async () => {
    await enter();
    await act(async () => input().focus());
    await key(input(), "Escape");
    await wait(1000);
    expect(out()).toBe(false);
    await leave(art());
    await enter();
    expect(out()).toBe(true);
  });

  it("a press on the mascot pins it, with what was typed; sending goes to the bot", async () => {
    await enter();
    const same = input();
    await type("half a thought");
    await press();
    expect(events).toEqual([{ type: "click" }]);
    expect(one("[data-peek]")).toBeNull();
    expect(input()).toBe(same);
    expect(input().value).toBe("half a thought");
    expect(one("[data-reply-open]")).not.toBeNull();
    await act(async () => pill().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(events.at(-1)).toEqual({ type: "send", text: "half a thought" });
  });

  it("closed by its X under the pointer, it goes", async () => {
    await enter();
    await press();
    await act(async () => one("[data-reply-close]")!.click());
    await wait(1000);
    expect(out()).toBe(false);
  });

  it("gives way to a call started from it, and does not come back by itself after", async () => {
    await enter();
    await pointer(pill(), "pointerover");
    await show({ call: { phase: "listening", muted: false, botAudible: false, push: false, startedAt: 1, line: "", transcript: [], note: null, notice: null, settings: {}, callSettings: {}, voices: null, voicesError: null, enrollment: { state: "none" }, previewing: null, captions: false } as unknown as FloatingSnapshot["call"] });
    expect(one("[data-reply-pill]")).toBeNull();
    await leave(art());
    await show({ call: null });
    await wait(1000);
    expect(out()).toBe(false);
  });

  it("hidden by the person, the pointer brings nothing out and a press still opens the field", async () => {
    await show({ field: null });
    await enter();
    expect(one("[data-reply-pill]")).toBeNull();
    await press();
    expect(one("[data-reply-pill]")).not.toBeNull();
  });

  it("never counts as what main keeps on screen: a hover does not move the mascot", async () => {
    const box = () => ({ left: 0, top: 200, width: 219, height: 36 }) as DOMRect;
    await enter();
    one(".fb-reply-call")!.getBoundingClientRect = box;
    expect(keepRectIn(host)).toBeNull();
    await press();
    one(".fb-reply-call")!.getBoundingClientRect = box;
    expect(keepRectIn(host)).toMatchObject({ width: 219 });
  });

  it("grows from one to five lines with the words, then scrolls; past one line main keeps it on screen", async () => {
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", { configurable: true, get() { return (this as HTMLTextAreaElement).value.split("\n").length * FIELD_LINE; } });
    try {
      await enter();
      const heights = [];
      for (const lines of [1, 2, 5, 9]) {
        await type(Array.from({ length: lines }, () => "word").join("\n"));
        heights.push([pill().style.height, one(".fb-reply-call")!.style.height, one(".fb-reply-call")!.hasAttribute("data-tall")]);
      }
      expect(heights).toEqual([["36px", "36px", false], ["56px", "56px", true], ["116px", "116px", true], ["116px", "116px", true]]);
      one(".fb-reply-call")!.getBoundingClientRect = () => ({ left: 0, top: 200, width: 219, height: 116 }) as DOMRect;
      expect(keepRectIn(host)).toMatchObject({ height: 116 });
      // sent: back to one line
      await key(input(), "Enter");
      expect(pill().style.height).toBe("36px");
    } finally {
      delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
    }
  });

  it("keeps to one line and scrolls where the window holds no room for more (Linux)", async () => {
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", { configurable: true, get() { return (this as HTMLTextAreaElement).value.split("\n").length * FIELD_LINE; } });
    try {
      fieldLines = 1;
      await show({});
      await enter();
      await type("one\ntwo\nthree");
      expect([pill().style.height, one(".fb-reply-call")!.style.height, one(".fb-reply-call")!.hasAttribute("data-tall")]).toEqual(["36px", "36px", false]);
      expect(input().value).toBe("one\ntwo\nthree");
    } finally {
      delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
    }
  });

  it("Enter sends, Shift+Enter makes a line, and Enter that picks a word in an input method does neither", async () => {
    await enter();
    await type("half a thought");
    const down = async (more: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more });
      if (more.isComposing) Object.defineProperty(event, "isComposing", { value: true });
      await act(async () => { input().dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(await down({ shiftKey: true })).toBe(false);
    expect(await down({ isComposing: true })).toBe(false);
    expect(events).toEqual([]);
    expect(await down({})).toBe(true);
    expect(events).toEqual([{ type: "send", text: "half a thought" }]);
    expect(input().value).toBe("");
  });
});

describe("what is typed and not sent is never lost by something else opening (#11704)", () => {
  const call = { phase: "listening", muted: false, botAudible: false, push: false, startedAt: 1, line: "", transcript: [], note: null, notice: null, settings: {}, callSettings: {}, voices: null, voicesError: null, enrollment: { state: "none" }, previewing: null, captions: false } as unknown as FloatingSnapshot["call"];
  const approval = { ...balloon!, kind: "approval" as const, input: null };
  const typed = async () => {
    await enter();
    await type("half a thought");
  };
  /** Nothing holds the field out by itself: the pointer brings it back, with the words. */
  const comesBackWithThem = async () => {
    await leave(art());
    await wait(1000);
    expect(out()).toBe(false);
    await enter();
    expect(out()).toBe(true);
    expect(input().value).toBe("half a thought");
  };

  it("Trombi's balloon takes the words of the field the press came from", async () => {
    await show({ mascot: { character: "trombi" } });
    document.elementFromPoint = () => one(".fb-body svg *");
    await typed();
    await press();
    expect(events).toEqual([{ type: "click" }]);
    expect(one("[data-reply-pill]")).toBeNull();
    expect(one<HTMLTextAreaElement>(".fb-balloon textarea")!.value).toBe("half a thought");
  });

  it("an approval that opens its balloon gives them back once it is answered", async () => {
    await typed();
    await show({ balloon: approval });
    expect(one("[data-reply-pill]")).toBeNull();
    await leave(art());
    await show({ balloon: null });
    await comesBackWithThem();
  });

  it("an approval over the pinned field too: the same words are in it after", async () => {
    await typed();
    await press();
    await show({ balloon: approval });
    await show({ balloon });
    expect(one("[data-reply-open]")).not.toBeNull();
    expect(input().value).toBe("half a thought");
  });

  it.each(["under the pointer", "pinned"])("a call started from the field %s leaves them for after it", async (where) => {
    await typed();
    if (where === "pinned") await press();
    await show({ balloon: null });
    await show({ call });
    expect(one("[data-reply-pill]")).toBeNull();
    if (where !== "pinned") await leave(art());
    await show({ call: null });
    await comesBackWithThem();
  });

  it("a second press, which opens the app, keeps them; the X and Escape drop them", async () => {
    await typed();
    await press();
    await press();
    expect(events.map((event) => event.type)).toEqual(["click", "dismiss", "open"]);
    await comesBackWithThem();
    await press();
    expect(input().value).toBe("half a thought");
    await act(async () => one("[data-reply-close]")!.click());
    await leave(art());
    await enter();
    expect(input().value).toBe("");
  });
});

describe("with point and chat, where a press starts it (#11705)", () => {
  /** The desktop window is hidden while the mode runs, and shown where it stood after. */
  const windowHidden = (hidden: boolean) => act(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  afterEach(() => { Reflect.deleteProperty(document, "hidden"); });

  it("a press starts the mode, by pointer or by Enter, and the field goes at once", async () => {
    await show({ point: true });
    await enter();
    expect(out()).toBe(true);
    await press();
    expect(events).toEqual([{ type: "point" }]);
    await wait(10);
    expect(out()).toBe(false);
    // the pointer still rests on the mascot until the layer is up: the field stays away
    await wait(HOVER_IN_MS * 5);
    expect(out()).toBe(false);
    await key(art(), "Enter");
    expect(events.at(-1)).toEqual({ type: "point" });
  });

  it("without the mode, the same press pins the field", async () => {
    await enter();
    await press();
    expect(events).toEqual([{ type: "click" }]);
    expect(one("[data-reply-open]")).not.toBeNull();
  });

  it("a finger opens the field even where the mode exists", async () => {
    await show({ point: true });
    await press({ pointerType: "touch" });
    expect(events).toEqual([{ type: "click" }]);
    expect(one("[data-reply-open]")).not.toBeNull();
  });

  it("a drag still moves the mascot and starts nothing", async () => {
    await show({ point: true });
    await pointer(art(), "pointerdown", { screenX: 60, screenY: 60 });
    await pointer(art(), "pointermove", { screenX: 63, screenY: 60 });
    expect(mover.moveBy).not.toHaveBeenCalled();
    await pointer(art(), "pointermove", { screenX: 64, screenY: 60 });
    await pointer(art(), "pointerup", { screenX: 64, screenY: 60 });
    expect(mover.moveBy).toHaveBeenCalledWith(4, 0);
    expect(events).toEqual([]);
  });

  it("back in its place the mascot is at its own size, and the field obeys the pointer again", async () => {
    await show({ point: true });
    await enter();
    await press();
    await windowHidden(true);
    await windowHidden(false);
    expect(interactive).toHaveBeenLastCalledWith(false);
    expect(stage().hasAttribute("data-hover")).toBe(false);
    await wait(1000);
    expect(out()).toBe(false);
    await enter();
    expect(out()).toBe(true);
    await leave(art());
    await wait(HOVER_OUT_MS + 10);
    expect(out()).toBe(false);
  });

  it("started by its menu row or its key while words are typed, it takes the field away and keeps the words", async () => {
    await show({ point: true });
    await enter();
    await act(async () => input().focus());
    await type("half a thought");
    await windowHidden(true);
    expect(wantsKeyboard).toHaveBeenLastCalledWith(false);
    await windowHidden(false);
    await wait(1000);
    expect(out()).toBe(false);
    await enter();
    expect(out()).toBe(true);
    expect(input().value).toBe("half a thought");
    // in use again: it stays, as any field that holds text
    await leave(art());
    await wait(HOVER_OUT_MS * 3);
    expect(out()).toBe(true);
  });

  it("pressed with words typed, the pointer leaving the mascot does not bring the field back out", async () => {
    await show({ point: true });
    await enter();
    await type("half a thought");
    await press();
    await leave(art());
    await wait(HOVER_IN_MS * 5);
    expect(out()).toBe(false);
    await enter();
    expect(out()).toBe(true);
    expect(input().value).toBe("half a thought");
  });

  it("where pointing cannot start at the press, the field is pinned with what was typed", async () => {
    await show({ point: true });
    await enter();
    await type("half a thought");
    await press();
    await show({ balloon });
    expect(one("[data-reply-open]")).not.toBeNull();
    expect(input().value).toBe("half a thought");
  });

  it("the count and its card work before and after the mode", async () => {
    await show({ point: true, waiting: { count: 1, latest: "", at: 1 } });
    await act(async () => badge()!.click());
    expect(one("[data-tray]")).not.toBeNull();
    await show({ tray: null });
    await wait(400);
    await press();
    await windowHidden(true);
    await show({ waiting: { count: 2, latest: "", at: 2 } });
    await windowHidden(false);
    expect(badge()!.querySelector(".fb-badge-count")!.textContent).toBe("2");
    await act(async () => badge()!.click());
    expect(one("[data-tray]")).not.toBeNull();
  });
});

describe("where the mascot answers, and the scroll that carries it (#11701)", () => {
  const at = (dx: number, dy = 0) => ({ clientX: HIT_CIRCLE.x + dx, clientY: HIT_CIRCLE.y + dy });
  const scroll = (deltaX: number, deltaY: number, more: WheelEventInit = {}) => act(async () => {
    const { clientX, clientY } = { ...at(0), ...more };
    // happy-dom's wheel event carries no place
    art().dispatchEvent(Object.defineProperties(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX, deltaY, ...more }), { clientX: { value: clientX }, clientY: { value: clientY }, ctrlKey: { value: more.ctrlKey === true } }));
  });
  // nothing painted anywhere: only the circle answers
  beforeEach(() => { document.elementFromPoint = () => null; });

  it("answers anywhere on the circle around it, between its shapes too, and nowhere past it", async () => {
    await pointer(art(), "pointermove", at(HIT_CIRCLE.r - 1));
    expect(stage().hasAttribute("data-hover")).toBe(true);
    expect(interactive).toHaveBeenLastCalledWith(true);
    await pointer(art(), "pointermove", at(HIT_CIRCLE.r + 1));
    expect(stage().hasAttribute("data-hover")).toBe(false);
    expect(interactive).toHaveBeenLastCalledWith(false);
    await pointer(art(), "pointerdown", at(0, HIT_CIRCLE.r + 1));
    await pointer(art(), "pointerup", at(0, HIT_CIRCLE.r + 1));
    expect(events).toEqual([]);
    await pointer(art(), "pointerdown", at(0, -HIT_CIRCLE.r + 1));
    await pointer(art(), "pointerup", at(0, -HIT_CIRCLE.r + 1));
    expect(events).toEqual([{ type: "click" }]);
  });

  it("is the reference's circle at our mascot's size", () => {
    // 80 px around a 56 px mark there, ours is about 61 px wide
    expect(HIT_CIRCLE.r * 2).toBeCloseTo((80 / 56) * 60.8, 0);
  });

  it("two fingers carry it with them, and put it down once they stop", async () => {
    await scroll(-12, 5);
    await scroll(-8, 0);
    expect(mover.moveBy.mock.calls).toEqual([[12, -5], [8, 0]]);
    expect(stage().dataset.activity).toBe("drag");
    expect(interactive).toHaveBeenLastCalledWith(true);
    // it left the pointer behind: still the same scroll
    await scroll(-20, 0, at(400));
    await pointer(art(), "pointermove", at(400));
    expect(mover.moveBy).toHaveBeenLastCalledWith(20, 0);
    expect(mover.moved).not.toHaveBeenCalled();
    await wait(SCROLL_END_MS + 10);
    expect(mover.moved).toHaveBeenCalledTimes(1);
    expect(stage().dataset.activity).not.toBe("drag");
    expect(interactive).toHaveBeenLastCalledWith(false);
    expect(events).toEqual([]);
  });

  it("does not move for a scroll beside it, a pinch, or a wheel that turns by lines", async () => {
    await scroll(0, 10, at(HIT_CIRCLE.r + 5));
    await scroll(0, 10, { ctrlKey: true });
    await scroll(0, 3, { deltaMode: 1 });
    await scroll(0, 0);
    expect(mover.moveBy).not.toHaveBeenCalled();
  });

  it("a press during the scroll puts it down first, and is a press like any other", async () => {
    await scroll(-12, 0);
    await pointer(art(), "pointerdown", at(0));
    expect(mover.moved).toHaveBeenCalledTimes(1);
    await pointer(art(), "pointerup", at(0));
    expect(events).toEqual([{ type: "click" }]);
    await wait(SCROLL_END_MS + 10);
    expect(mover.moved).toHaveBeenCalledTimes(1);
  });
});

describe("a finger on the mascot", () => {
  it("brings nothing out by itself: its press opens the field, the count opens the card", async () => {
    await show({ waiting: { count: 1, latest: "Send an email", at: 1 } });
    await pointer(art(), "pointermove", { pointerType: "touch" });
    await wait(HOVER_IN_MS + 50);
    expect(out()).toBe(false);
    await press({ pointerType: "touch" });
    expect(events).toEqual([{ type: "click" }]);
    await show({ balloon: null });
    await act(async () => badge()!.click());
    expect(one("[data-tray]")).not.toBeNull();
  });
});

describe("what waits on the person", () => {
  it("is said in words, then folds into the count, kept up to date with the card closed", async () => {
    await show({ waiting: { count: 1, latest: "Send an email", at: 10 } });
    expect(badge()!.hasAttribute("data-spelled")).toBe(true);
    expect(badge()!.querySelector(".fb-badge-words")!.textContent).toBe("Send an email");
    await wait(ANNOUNCE_MS - 50);
    expect(badge()!.hasAttribute("data-spelled")).toBe(true);
    await wait(60);
    expect(badge()!.hasAttribute("data-spelled")).toBe(false);
    expect(badge()!.querySelector(".fb-badge-count")!.textContent).toBe("1");
    await show({ waiting: { count: 2, latest: "Edit a file", at: 20 } });
    expect(badge()!.hasAttribute("data-spelled")).toBe(true);
    expect(badge()!.getAttribute("aria-label")).toBe("2 requests wait for you");
    // one answered elsewhere while the words are out: they still fold
    await show({ waiting: { count: 1, latest: "Edit a file", at: 20 } });
    await wait(ANNOUNCE_MS + 10);
    expect(badge()!.hasAttribute("data-spelled")).toBe(false);
    expect(badge()!.getAttribute("aria-label")).toBe("1 request waits for you");
    await show({ waiting: null });
    await wait(400);
    expect(badge()).toBeNull();
  });

  it("the count grows with the mascot, and lets it go when it vanishes under the pointer", async () => {
    await show({ waiting: { count: 1, latest: "", at: 1 } });
    await pointer(badge()!, "pointerover");
    expect(stage().hasAttribute("data-hover")).toBe(true);
    await show({ waiting: null });
    await wait(400);
    expect(stage().hasAttribute("data-hover")).toBe(false);
    expect(interactive).toHaveBeenLastCalledWith(false);
  });

  it("pressed, it opens the card above the mascot, which is back at its own size", async () => {
    await show({ waiting: { count: 1, latest: "", at: 1 } });
    await pointer(badge()!, "pointerover");
    await wait(HOVER_IN_MS + 10);
    expect(out()).toBe(true);
    await act(async () => badge()!.click());
    expect(events).toEqual([{ type: "tray", open: true }]);
    expect(one("[data-tray]")).not.toBeNull();
    expect(stage().hasAttribute("data-hover")).toBe(false);
    expect(out()).toBe(false);
    expect(interactive).toHaveBeenLastCalledWith(false);
    // above the head (#11704): down into the stage's empty room, never as far as the character
    const down = -Number.parseFloat(one("[data-tray]")!.style.marginBottom);
    expect(down).toBeGreaterThan(0);
    expect(down - 8).toBeLessThan(MASCOT_STAGE.top);
    // the count gives its place to the card it opened
    expect(badge()!.hasAttribute("data-open")).toBe(true);
  });

  it("by keyboard: the card takes the focus, Escape closes it and gives the focus back", async () => {
    await show({ waiting: { count: 1, latest: "", at: 1 } });
    await act(async () => { badge()!.focus(); badge()!.click(); });
    expect(document.activeElement).toBe(one("[data-tray]"));
    await key(one("[data-tray]")!, "Escape");
    expect(events.at(-1)).toEqual({ type: "tray", open: false });
    expect(document.activeElement).toBe(badge());
    await wait(400);
    expect(one("[data-tray]")).toBeNull();
    await key(art(), "Enter");
    expect(events.at(-1)).toEqual({ type: "click" });
    expect(one("[data-reply-open]")).not.toBeNull();
    await key(art(), "Escape");
    expect(events.at(-1)).toEqual({ type: "dismiss" });
  });

  it("is on the field's bell while the field is pinned, and only there", async () => {
    await show({ waiting: { count: 2, latest: "", at: 1 } });
    expect(one("[data-pill-bell]")!.textContent).toBe("");
    await press();
    expect(badge()).toBeNull();
    expect(one("[data-pill-bell]")!.textContent).toBe("2");
    await act(async () => one("[data-pill-bell]")!.click());
    expect(one("[data-tray]")).not.toBeNull();
  });

  it("taken off the mascot in Customize, the bell still says it", async () => {
    await show({ waiting: { count: 2, latest: "Edit a file", at: 1, hidden: true } });
    expect(badge()).toBeNull();
    expect(one("[data-pill-bell]")!.textContent).toBe("2");
  });
});

describe("the style", () => {
  const css = readFileSync(join(__dirname, "floating-bots.css"), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }));

  it("never draws the mascot itself see-through", () => {
    const mascot = rules.filter(({ selector }) => /\.(fb-body|fb-grow|fb-art|fb-stage(\[[^\]]*\])*|fb-away|fb-away-owl)$/.test(selector));
    expect(mascot.length).toBeGreaterThan(8);
    for (const { selector, body } of mascot) expect(/opacity|fb-pop/.test(body), selector).toBe(false);
    const away = css.slice(css.indexOf("@keyframes fb-away-in"));
    expect(away.slice(0, away.indexOf("\n}"))).not.toContain("opacity");
  });

  it("moves the field, the count and the card by transform and opacity, on the motion tokens", () => {
    const moving = rules.filter(({ selector, body }) => /fb-badge|fb-bell-count|fb-tray|data-peek/.test(selector) && /transition|animation/.test(body));
    expect(moving.length).toBeGreaterThan(5);
    for (const { selector, body } of moving) for (const [, kind, value] of body.matchAll(/(transition|animation):([^;]+);/g)) {
      if (value!.trim() === "none") continue;
      for (const part of value!.split(/,(?![^(]*\))/)) {
        expect(part, selector).toMatch(/var\(--transition-duration-[a-z]+\) var\(--ease-[a-z-]+\)/);
        if (kind === "transition") expect(part.trim(), selector).toMatch(/^(transform|translate|opacity) /);
      }
    }
  });
});
