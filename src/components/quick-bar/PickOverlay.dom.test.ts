// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PickOverlay } from "./PickOverlay";
import type { QuickView } from "./protocol";

const frame = { x: 40, y: 120, width: 300, height: 40 };
type Call = NonNullable<NonNullable<QuickView["voice"]>["call"]>;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const input = vi.fn();

function draw(view: Partial<QuickView>) {
  const full: QuickView = { bots: [{ id: "a", name: "Wren", title: "", color: "green" }], selected: "a", locale: "en", app: "Sagax", picking: {}, ...view };
  flushSync(() => root.render(createElement(PickOverlay, { view: full, input })));
  return host.querySelector<HTMLElement>("[data-pick-overlay]")!;
}
const press = (target: Element, init: MouseEventInit = {}) =>
  flushSync(() => target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ...init })));
const key = (type: "keydown" | "keyup", init: KeyboardEventInit) =>
  flushSync(() => window.dispatchEvent(new KeyboardEvent(type, init)));

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  input.mockClear();
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("a plain click takes one element, a click with ⌘ held asks for more, and Escape closes", () => {
  const overlay = draw({ picking: { frame } });
  press(overlay);
  expect(input).toHaveBeenLastCalledWith({ kind: "pickAt" });
  press(overlay, { metaKey: true });
  expect(input).toHaveBeenLastCalledWith({ kind: "pickAt", more: true });
  // A press on the bar's own controls is never a pick.
  input.mockClear();
  press(overlay.querySelector("[data-point-bar]")!);
  expect(input).not.toHaveBeenCalled();
  key("keydown", { key: "Escape" });
  expect(input).toHaveBeenLastCalledWith({ kind: "close" });
});

it("draws the bar where the Quick bar is, never in a corner", () => {
  // D-20261217-017: the main process says where the Quick bar's window is inside the layer; the layer draws the
  // same compact bar in the same frame, so the bar stays put when the layer comes and goes.
  const overlay = draw({ picking: { bar: { x: 328, y: 216, width: 544 } } });
  const place = overlay.querySelector<HTMLElement>("[data-quick-place]")!;
  expect([place.style.left, place.style.top, place.style.width]).toEqual(["328px", "216px", "544px"]);
  expect(overlay.querySelector("[data-point-bar]")!.closest("[data-quick-place]")).toBe(place);
  expect(overlay.querySelector<HTMLElement>("[data-point-bar]")!.style.right).toBe("");
});

it("draws the bot's arrow and name where the system's pointer is from the first frame, before any move", () => {
  const overlay = draw({ picking: { pointer: { x: 300, y: 200 } } });
  const cursor = overlay.querySelector<HTMLElement>("[data-point-cursor]")!;
  expect(cursor.style.transform).toBe("translate3d(300px, 200px, 0)");
  // what to do is said in words; the bot's name is there for a screen reader
  expect(cursor.querySelector(".point-name")!.lastChild!.textContent).toBe("Point at anything, click to choose");
  expect(cursor.querySelector(".point-name .sr-only")!.textContent).toBe("Wren. ");
  // A first pointer that comes only after the name has left never flashes the name.
  flushSync(() => root.unmount());
  root = createRoot(host);
  draw({ picking: {} });
  flushSync(() => vi.advanceTimersByTime(2600));
  const late = draw({ picking: { pointer: { x: 10, y: 10 } } });
  expect(late.querySelector("[data-point-cursor]")).not.toBeNull();
  expect(late.querySelector(".point-name")).toBeNull();
});

it("the words at the pointer go on its left where the screen's right edge would cut them", () => {
  const overlay = draw({ picking: { mascot: true, pointer: { x: 300, y: 400 } } });
  const cursor = overlay.querySelector<HTMLElement>("[data-point-cursor]")!;
  Object.defineProperty(cursor.querySelector(".point-name")!, "offsetWidth", { value: 220 });
  const flips = (x: number) => {
    overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: 400 }));
    return cursor.hasAttribute("data-flip");
  };
  expect([window.innerWidth - 300, window.innerWidth - 200, 300].map(flips)).toEqual([false, true, false]);
});

it("holding ⌘ shows a + on the pointer, and letting go takes it away", () => {
  const overlay = draw({ picking: { frame } });
  // A move is not a discrete event: act lets React apply it.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => { overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 140 })); });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  const cursor = overlay.querySelector<HTMLElement>("[data-point-cursor]")!;
  expect(cursor.style.transform).toBe("translate3d(200px, 140px, 0)");
  expect(cursor.querySelector("[data-point-more]")).toBeNull();
  key("keydown", { key: "Meta", metaKey: true });
  expect(cursor.querySelector("[data-point-more]")).not.toBeNull();
  key("keyup", { key: "Meta", metaKey: false });
  expect(cursor.querySelector("[data-point-more]")).toBeNull();
  // The bot's name by the pointer leaves after a while.
  expect(cursor.querySelector(".point-name .sr-only")!.textContent).toBe("Wren. ");
  expect(cursor.querySelector(".point-name")!.hasAttribute("data-out")).toBe(false);
  flushSync(() => vi.advanceTimersByTime(2500));
  expect(cursor.querySelector(".point-name")!.hasAttribute("data-out")).toBe(true);
});

it("the field reads the Quick bar's one placeholder: a bot without a title shows no dangling dot", () => {
  // The role-less bot: the layer reads barPlaceholder, the same text the Quick bar's input builds.
  const plain = draw({ picking: {} });
  const field = plain.querySelector("input")!;
  expect(field.getAttribute("placeholder")).toBe("Write a message to Wren");
  expect(field.getAttribute("aria-label")).toBe("Write a message to Wren");
  // A titled bot joins the title with the one dot, as the Quick bar does.
  flushSync(() => root.unmount());
  root = createRoot(host);
  const titled = draw({ picking: {}, bots: [{ id: "a", name: "Wren", title: "Research", color: "green" }] as QuickView["bots"] });
  expect(titled.querySelector("input")!.getAttribute("placeholder")).toBe("Write a message to Wren · Research");
});

it("rests, then outlines with the app and what the element is above it", () => {
  let overlay = draw({ picking: {} });
  const bar = () => overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar().dataset.state).toBe("rest");
  // 2026-12-16 (M-20261216-001): the guide lines and their key hints are gone; the bar is the person's
  // field, so at rest it shows the placeholder and no key cap, and nothing turns while the pointer waits.
  expect(bar().querySelector("input")!.getAttribute("placeholder")).toContain("message to Wren");
  expect(bar().querySelector("kbd")).toBeNull();
  expect(overlay.textContent).not.toContain("⌘");
  flushSync(() => vi.advanceTimersByTime(7000));
  expect(bar().querySelector("input")!.getAttribute("placeholder")).toContain("message to Wren");
  expect(overlay.querySelector("[data-pick-outline]")).toBeNull();
  overlay = draw({ picking: { frame, role: "AXTextArea", app: "Mail" } });
  expect(bar().dataset.state).toBe("hover");
  const outline = overlay.querySelector<HTMLElement>("[data-pick-outline]")!;
  expect([outline.style.left, outline.style.top, outline.style.width, outline.style.height]).toEqual(["40px", "120px", "300px", "40px"]);
  const tag = overlay.querySelector<HTMLElement>("[data-pick-tag]")!;
  expect(tag.textContent).toBe("MMailText field");
  expect([tag.style.left, tag.style.top]).toEqual(["40px", "75px"]);
  // With the app's icon and the element's title, read with the app's name (D-20261215-017): icon, app, "kind, title".
  overlay = draw({ picking: { frame, role: "AXTextArea", app: "Mail", icon: "iVBORw0KGgo=", title: "Q4 budget review" } });
  const shown = overlay.querySelector<HTMLElement>("[data-pick-tag]")!;
  expect(shown.querySelector("img.point-tag-icon")!.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(shown.textContent).toBe("MailText field, Q4 budget review");
});

it("keeps every picked outline, with no key hint in the bar", () => {
  let overlay = draw({ picking: { frame, picked: [frame] } });
  expect(overlay.querySelector<HTMLElement>("[data-point-bar]")!.dataset.state).toBe("picked");
  expect(overlay.querySelectorAll("[data-pick-picked]")).toHaveLength(1);
  // The outline under the pointer is the picked one: only the picked frame shows.
  expect(overlay.querySelector("[data-pick-outline]")).toBeNull();
  // 2026-12-16 (M-20261216-001): the "Hold ⌘ to pick more" line is gone with the key hints.
  expect(overlay.querySelector("[data-point-bar]")!.textContent).not.toContain("⌘");
  overlay = draw({ picking: { frame: null, picked: [frame, { ...frame, y: 300 }] } });
  expect(overlay.querySelector<HTMLElement>("[data-point-bar]")!.dataset.state).toBe("several");
  expect([...overlay.querySelectorAll<HTMLElement>("[data-pick-picked]")].map(done => done.style.top)).toEqual(["120px", "300px"]);
  // One pick keeps its tag (state 3); with several, the pointer over a picked outline shows no tag (state 4),
  // and over an element not picked yet the tag is back.
  expect(draw({ picking: { frame, app: "Mail", picked: [frame] } }).querySelector("[data-pick-tag]")).not.toBeNull();
  expect(draw({ picking: { frame, app: "Mail", picked: [frame, { ...frame, y: 300 }] } }).querySelector("[data-pick-tag]")).toBeNull();
  expect(draw({ picking: { frame: { ...frame, y: 400 }, app: "Mail", picked: [frame, { ...frame, y: 300 }] } })
    .querySelector("[data-pick-tag]")).not.toBeNull();
});

it("the voice button calls, the call listens over the picks, and a send says who is asked", () => {
  const voice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as unknown as NonNullable<QuickView["voice"]>;
  let overlay = draw({ voice, picking: { picked: [frame] } });
  flushSync(() => overlay.querySelector<HTMLButtonElement>('button[aria-label^="Talk with Wren"]')!.click());
  expect(input).toHaveBeenLastCalledWith({ kind: "call", botId: "a", action: "start" });
  // The mic dictates with the layer and its outlines kept (D-20261215-017); the bar listens and stops it.
  // 2026-12-16 (M-20261216-001): the bar's mic is the composer's own button now, named by its data hook.
  flushSync(() => overlay.querySelector<HTMLButtonElement>("button[data-composer-mic]")!.click());
  // The composer's mic carries the draft with the start (empty here), as it does in the composer.
  expect(input).toHaveBeenLastCalledWith({ kind: "dictate", botId: "a", action: "start", text: "" });
  const recording = { ...voice, dictation: { phase: "recording", seconds: 1, levels: [], text: "check the cloud line" } } as NonNullable<QuickView["voice"]>;
  overlay = draw({ voice: recording, picking: { picked: [frame] } });
  expect(overlay.querySelector<HTMLElement>("[data-point-bar]")!.dataset.state).toBe("listening");
  // 2026-12-17 (D-20261217-018, review of #8288): the one bar shows the mic's words as they come and its time, as
  // the large bar did, on the layer too; Listening stays until a word is there.
  expect(overlay.querySelector("[data-dictation-words]")!.textContent).toBe("check the cloud line");
  expect(overlay.querySelector("[data-dictation-time]")!.textContent).toBe("0:01");
  expect(overlay.querySelectorAll("[data-pick-picked]")).toHaveLength(1);
  flushSync(() => overlay.querySelector<HTMLButtonElement>('button[aria-label="Stop dictation"]')!.click());
  expect(input).toHaveBeenLastCalledWith({ kind: "dictate", botId: "a", action: "stop" });
  // Once the words are in, the bar comes back with them.
  overlay = draw({ voice: { ...recording, dictation: { ...recording.dictation, phase: "idle" } }, picking: { picked: [frame] } });
  expect(input).toHaveBeenLastCalledWith({ kind: "close" });
  const call = { phase: "listening", muted: false } as NonNullable<NonNullable<QuickView["voice"]>["call"]>;
  overlay = draw({ voice: { ...voice, call }, picking: { picked: [frame] } });
  const bar = overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar.dataset.state).toBe("listening");
  expect(bar.textContent).toContain("Listening");
  expect(overlay.querySelectorAll("[data-pick-picked]")).toHaveLength(1);
  flushSync(() => bar.querySelector<HTMLButtonElement>('button[aria-label="Hang up"]')!.click());
  expect(input).toHaveBeenLastCalledWith({ kind: "call", botId: "a", action: "end" });
  overlay = draw({ voice: { ...voice, call: { ...call, phase: "thinking" } }, picking: { picked: [frame] } });
  expect(bar.dataset.state).toBe("sending");
  expect(bar.textContent).toContain("Asking Wren…");
  // The call can still be ended while it thinks.
  expect(bar.querySelector('button[aria-label="Hang up"]')).not.toBeNull();
  expect(overlay.querySelector("[data-pick-picked]")!.hasAttribute("data-sent")).toBe(true);
});

it("Tab still turns to the next bot, with no guide line saying so", () => {
  const bots = [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }] as QuickView["bots"];
  const overlay = draw({ bots, picking: {} });
  const bar = overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  // 2026-12-16 (M-20261216-001): the "Tab to switch bots" line is gone; the key keeps working.
  expect(bar.textContent).not.toContain("switch bots");
  key("keydown", { key: "Tab" });
  expect(input).toHaveBeenLastCalledWith({ kind: "choose", botId: "b" });
  key("keydown", { key: "Tab", shiftKey: true });
  expect(input).toHaveBeenLastCalledWith({ kind: "choose", botId: "b" });
  input.mockClear();
  // One bot: nothing to turn to.
  draw({ picking: {} });
  key("keydown", { key: "Tab" });
  expect(input).not.toHaveBeenCalled();
});

it("the person types in the layer's field and the send goes with the picks the page holds", () => {
  const overlay = draw({ picking: { frame, picked: [frame] } });
  const field = overlay.querySelector<HTMLInputElement>("input.point-field")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Check the cloud line");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // The send shows once there is text; submitting sends, and the page's session carries the picks with it
  // (session.test.ts, the send with picks).
  const submit = overlay.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(submit).not.toBeNull();
  flushSync(() => submit.click());
  expect(input).toHaveBeenLastCalledWith({ kind: "send", botId: "a", text: "Check the cloud line" });
});

it("on send the picks fly into the bar and fade, and Asking stays at least 1500 ms", () => {
  draw({ picking: { frame, picked: [frame] } });
  // The page sends: it drops its picks at once and its answer turns busy.
  let overlay = draw({ answer: { lines: [], busy: true, waiting: false, error: false }, picking: { picked: [] } });
  const bar = overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar.dataset.state).toBe("sending");
  expect(bar.querySelector("[data-line]")!.textContent).toBe("Asking Wren…");
  // The bar is no longer one live region (partial dictation must stay silent). "Asking" is still announced.
  expect(bar.querySelector("[data-bar-status]")?.getAttribute("aria-live")).toBe("polite");
  expect(bar.querySelector("[data-bar-status]")?.textContent).toBe("Asking Wren…");
  const flight = overlay.querySelector<HTMLElement>("[data-pick-flight]")!;
  expect([flight.style.left, flight.style.top]).toEqual(["40px", "120px"]);
  // 220 ms flight then 120 ms fade, and the flying outline is gone.
  flushSync(() => vi.advanceTimersByTime(340));
  expect(overlay.querySelector("[data-pick-flight]")).toBeNull();
  // The answer comes at once: "Asking" still holds until 1500 ms.
  overlay = draw({ answer: { lines: [], busy: false, waiting: false, error: false }, picking: {} });
  expect(bar.dataset.state).toBe("sending");
  flushSync(() => vi.advanceTimersByTime(1200));
  expect(bar.dataset.state).toBe("rest");
});

it("opened while an earlier answer runs, the layer outlines and tags as usual, and only its own send says Asking", () => {
  const busy = { lines: [], busy: true, waiting: false, error: false };
  // The bar offers its pick entry while the bot answers: that answer was not sent from this layer.
  let overlay = draw({ answer: busy, picking: { frame, role: "AXTextArea", app: "Mail" } });
  const bar = overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar.dataset.state).toBe("hover");
  expect(bar.textContent).not.toContain("Asking");
  expect(overlay.querySelector("[data-pick-outline]")).not.toBeNull();
  expect(overlay.querySelector("[data-pick-tag]")).not.toBeNull();
  // A pick shows filled, never faded as if sent, and the next element still gets its outline.
  overlay = draw({ answer: busy, picking: { frame: { ...frame, y: 300 }, app: "Mail", picked: [frame] } });
  expect(bar.dataset.state).toBe("picked");
  expect(overlay.querySelector("[data-pick-picked]")!.hasAttribute("data-sent")).toBe(false);
  expect(overlay.querySelector("[data-pick-outline]")).not.toBeNull();
  flushSync(() => vi.advanceTimersByTime(2000));
  expect(bar.dataset.state).toBe("picked");
  // A call started from this layer sends while that answer still runs: now it says who is asked.
  const voice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as unknown as NonNullable<QuickView["voice"]>;
  draw({ answer: busy, voice: { ...voice, call: { phase: "listening", muted: false } as Call }, picking: { picked: [frame] } });
  expect(bar.dataset.state).toBe("listening");
  draw({ answer: busy, voice: { ...voice, call: { phase: "thinking", muted: false } as Call }, picking: { picked: [frame] } });
  expect(bar.dataset.state).toBe("sending");
  expect(bar.textContent).toContain("Asking Wren…");
});

it("after Tab drops the picks, the next send flies none of the other bot's outlines", () => {
  const bots = [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }] as QuickView["bots"];
  draw({ bots, picking: { frame, picked: [frame] } });
  // Tab turns to Finch: the layer drops Wren's picks.
  draw({ bots, selected: "b", picking: { frame: null, picked: [] } });
  const voice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as unknown as NonNullable<QuickView["voice"]>;
  draw({ bots, selected: "b", voice: { ...voice, call: { phase: "listening", muted: false } as Call }, picking: {} });
  const overlay = draw({ bots, selected: "b", voice: { ...voice, call: { phase: "thinking", muted: false } as Call }, picking: {} });
  expect(overlay.querySelector<HTMLElement>("[data-point-bar]")!.dataset.state).toBe("sending");
  expect(overlay.querySelector("[data-pick-flight]")).toBeNull();
});

it("keeps a refused microphone alert with the input across pointing updates until the error clears", () => {
  const voice: NonNullable<QuickView["voice"]> = {
    engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] },
    error: "Microphone denied", actions: ["microphone"],
  };
  for (const picking of [{}, { frame }, { picked: [frame] }]) {
    const overlay = draw({ voice, picking });
    expect(overlay.querySelector("input")).toBeTruthy();
    expect(overlay.querySelector('[role="alert"]')?.textContent).toContain(voice.error);
  }
  const button = host.querySelector<HTMLButtonElement>('[data-voice-action="microphone"]')!;
  press(button);
  button.click();
  expect(input.mock.calls).toEqual([[{ kind: "voiceHelp", action: "microphone", botId: "a" }]]);
  expect(draw({}).querySelector('[role="alert"]')).toBeNull();
});

it("point and chat: the mascot follows beside the arrow, and the label names the app and its window (#11705)", () => {
  const picking = { frame, role: "AXTextArea", app: "Mail", title: "Body", window: "Q4 budget review", pointer: { x: 300, y: 200 } };
  let overlay = draw({ picking });
  expect(overlay.querySelector("[data-point-mascot]")).toBeNull();
  expect(overlay.querySelector("[data-pick-tag]")!.textContent).toBe("MMailText field, Body");
  overlay = draw({ picking: { ...picking, mascot: true } });
  expect(overlay.querySelector("[data-point-cursor] [data-point-mascot]")).not.toBeNull();
  expect(overlay.querySelector(".point-arrow")).not.toBeNull();
  expect(overlay.querySelector("[data-pick-tag]")!.textContent).toBe("MMailQ4 budget review");
  // No window title: the label says what the element is, as the bar's own layer does.
  overlay = draw({ picking: { ...picking, window: undefined, mascot: true } });
  expect(overlay.querySelector("[data-pick-tag]")!.textContent).toBe("MMailText field, Body");
  // Each piece goes when the person hid it; the arrow and the outline stay.
  overlay = draw({ picking: { ...picking, mascot: true }, pointParts: ["menu"] });
  expect(overlay.querySelector("[data-point-mascot]")).toBeNull();
  expect(overlay.querySelector("[data-pick-tag]")).toBeNull();
  expect(overlay.querySelector(".point-arrow")).not.toBeNull();
  expect(overlay.querySelector("[data-pick-outline]")).not.toBeNull();
});

it("the mascot at the pointer grows in from 0.6 with a fade and no blur, and is there at once under reduced motion", () => {
  const css = readFileSync("src/components/quick-bar/point-overlay.css", "utf8");
  expect(css).toMatch(/\.point-mascot \{[^}]*animation: point-mascot-in var\(--transition-duration-ui\)/);
  const frames = /@keyframes point-mascot-in \{(.*)\}/.exec(css)![1]!;
  expect(frames).toContain("from { opacity: 0; transform: scale(.6); }");
  expect(frames).not.toContain("blur");
  expect(css.slice(css.indexOf("prefers-reduced-motion"))).toContain(".point-mascot { animation: none; transition: none; }");
});

it("the pointer moves by transform on the same node, with no render per move", () => {
  const overlay = draw({ picking: { mascot: true, pointer: { x: 300, y: 200 } } });
  const cursor = overlay.querySelector<HTMLElement>("[data-point-cursor]")!;
  const changed = vi.fn();
  const watch = new MutationObserver(changed);
  watch.observe(overlay, { subtree: true, childList: true, attributes: true });
  for (let x = 301; x <= 320; x++) overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: 200 }));
  const records = watch.takeRecords();
  watch.disconnect();
  expect(overlay.querySelector("[data-point-cursor]")).toBe(cursor);
  expect(cursor.style.transform).toBe("translate3d(320px, 200px, 0)");
  // the mascot turns once toward where it goes; a straight line draws nothing more on it
  const on = (name: string) => records.filter(record => (record.target as Element).className === name);
  expect(new Set(records.map(record => `${(record.target as Element).className}:${record.attributeName}`))).toEqual(new Set(["point-cursor:style", "point-mascot:style"]));
  expect(on("point-cursor")).toHaveLength(20);
  expect(on("point-mascot")).toHaveLength(1);
});

it("the mascot at the pointer looks where the pointer goes, and stays still under reduced motion", () => {
  const go = (overlay: HTMLElement, x: number, y: number) => overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
  const look = () => {
    const overlay = draw({ picking: { mascot: true, pointer: { x: 300, y: 200 } } });
    const mascot = overlay.querySelector<HTMLElement>("[data-point-mascot]")!;
    const turns: string[] = [];
    for (const [x, y] of [[300, 200], [305, 200], [330, 200], [300, 200], [300, 240]] as const) {
      go(overlay, x, y);
      turns.push(mascot.style.rotate);
    }
    return turns;
  };
  // a trembling hand (5 px) turns nothing
  expect(look()).toEqual(["", "", "10deg", "-10deg", "0deg"]);
  const real = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  try {
    flushSync(() => root.unmount());
    root = createRoot(host);
    expect(look()).toEqual(["", "", "", "", ""]);
  } finally {
    window.matchMedia = real;
  }
});

it("says once that words are in the field, and once that they left with the send", () => {
  const overlay = draw({ picking: {} });
  const field = overlay.querySelector("input")!;
  const type = (value: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  input.mockClear();
  type("W");
  type("What");
  flushSync(() => field.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(input.mock.calls.map(([action]) => action)).toEqual([
    { kind: "typing", on: true }, { kind: "typing", on: false }, { kind: "send", botId: "a", text: "What" }]);
});

it("the mascot beside the pointer steps aside where it would cover the bar, and comes back past it (#11705)", () => {
  const overlay = draw({ picking: { mascot: true, pointer: { x: 20, y: 20 } } });
  const cursor = overlay.querySelector<HTMLElement>("[data-point-cursor]")!;
  const bar = overlay.querySelector<HTMLElement>("[data-point-bar]")!;
  bar.getBoundingClientRect = () => new DOMRect(300, 200, 440, 54);
  const aside = (x: number, y: number) => {
    overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
    return cursor.hasAttribute("data-over-bar");
  };
  // just above the voice button at the bar's end, not on the bar yet: the mascot would be on the button
  expect(aside(690, 170)).toBe(true);
  expect(aside(690, 120)).toBe(false);
  expect(aside(730, 190)).toBe(false);
  expect(aside(260, 210)).toBe(true);
  expect(aside(500, 260)).toBe(false);
});

it("says when a press could not be read, and keeps the words (#11705)", () => {
  let overlay = draw({ picking: { mascot: true } });
  expect(overlay.querySelector("[data-pick-note]")).toBeNull();
  const field = overlay.querySelector("input")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "What is this?");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  overlay = draw({ picking: { mascot: true, missed: true } });
  expect(overlay.querySelector("[data-pick-note]")!.textContent).toContain("couldn’t read this selection");
  expect(overlay.querySelector("input")!.value).toBe("What is this?");
});
