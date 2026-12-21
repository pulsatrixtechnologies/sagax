// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_CALL_SETTINGS } from "@/lib/voice-mode/call-settings";
import { DEFAULT_VOICE_MODE_SETTINGS } from "../../../shared/voice-mode";
import { QuickBar } from "./QuickPanel";
import type { QuickView, QuickVoice } from "./protocol";

function mount() {
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const input = vi.fn();
  const voice: QuickVoice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } };
  const view: QuickView = { selected: "a", bots: [{ id: "a", name: "Wren", title: "", color: "green" }], app: "Sagax", locale: "en", voice };
  const draw = () => flushSync(() => root.render(createElement(QuickBar, { view, input })));
  const button = (selector: string) => node.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => flushSync(() => button(selector).click());
  const connect = () => {
    voice.call = { phase: "connecting", startedAt: Date.now(), muted: false, botAudible: false,
      settings: DEFAULT_VOICE_MODE_SETTINGS, callSettings: DEFAULT_CALL_SETTINGS, line: "", transcript: [],
      note: null, notice: null, voices: [], voicesError: null, push: false, enrollment: { state: "none" }, previewing: null };
    draw();
    return voice.call;
  };
  draw();
  cleanup = () => { root.unmount(); node.remove(); };
  return { input, voice, view, draw, button, click, connect, node };
}
let cleanup: () => void;
afterEach(() => { cleanup?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps the call and send circles the same size as the mic", () => {
  const { node, button } = mount();
  const size = (el: HTMLElement) => [...el.classList].find(token => token.startsWith("size-"));
  const mic = size(button("[data-composer-mic]"));
  expect(mic).toBeDefined();
  const call = size(button('button[aria-label="Talk with Wren (voice mode)"]'));
  const field = node.querySelector("input")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect([call, size(button('button[type="submit"]'))]).toEqual([mic, mic]);
});

it("taps to dictate, holds to stop, and keeps the words in the draft without sending", () => {
  const { input, voice, draw, button, node } = mount();
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const mic = button("[data-composer-mic]");
  mic.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  mic.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  mic.click();
  expect(input.mock.calls.map(([a]) => a.action)).toEqual(["start"]);
  now.mockReturnValue(2000);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true }));
  voice.dictation = { phase: "recording", text: "Hello", seconds: 4, levels: [1] };
  draw();
  // 2026-12-17 (D-20261217-018): the one Quick bar listens in its own row (wave, Listening, stop) where the
  // large bar drew the composer's chip; the words come back in its field once the mic is done (below).
  // 2026-12-17 (review of #8288): the large bar showed the words in its field while the mic heard them, and its
  // chip the time: the listening row shows both.
  const bar = node.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar.dataset.state).toBe("listening");
  expect(bar.querySelector("[data-dictation-words]")?.textContent).toBe("Hello");
  expect(bar.querySelector("[data-dictation-time]")?.textContent).toBe("0:04");
  expect(node.querySelector('button[aria-label="Stop dictation"]')).toBeTruthy();
  now.mockReturnValue(3000);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "d" }));
  expect(input.mock.calls.at(-1)?.[0].action).toBe("stop");
  voice.dictation.phase = "idle";
  draw();
  expect(node.querySelector("input")?.value).toBe("Hello");
  expect(input.mock.calls.some(([a]) => a.kind === "send")).toBe(false);
});

it("sends the mic's words at once from the bar, and Escape drops the dictation, as the large bar's chip did", () => {
  // D-20261217-018: nothing the large bar did is lost. Its dictation chip sent the words in one press and
  // Escape cancelled; the compact bar's listening row keeps both.
  const { input, voice, draw, node } = mount();
  voice.dictation = { phase: "recording", text: "Check the cloud line", seconds: 2, levels: [1] };
  draw();
  flushSync(() => node.querySelector<HTMLButtonElement>("[data-dictation-send]")!.click());
  expect(input).toHaveBeenLastCalledWith({ kind: "dictate", botId: "a", action: "stop" });
  voice.dictation = { phase: "idle", text: "Check the cloud line", seconds: 0, levels: [] };
  draw();
  expect(input).toHaveBeenLastCalledWith({ kind: "send", botId: "a", text: "Check the cloud line" });
  voice.dictation = { phase: "recording", seconds: 1, levels: [] };
  draw();
  flushSync(() => node.firstElementChild!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
  expect(input).toHaveBeenLastCalledWith({ kind: "dictate", botId: "a", action: "cancel" });
  expect(input).not.toHaveBeenCalledWith({ kind: "close" });
});

/** An element is announced while it sits in a live region. */
function liveRegion(element: Element | null): Element | null {
  return element?.closest("[aria-live], [role='status'], [role='log'], [role='alert']") ?? null;
}

it("announces the finished dictation phrase and not the partial words", () => {
  const { voice, draw, node } = mount();
  const bar = () => node.querySelector<HTMLElement>("[data-point-bar]")!;
  voice.dictation = { phase: "recording", text: "Check the clo", seconds: 1, levels: [1], final: "" };
  draw();
  const partial = bar().querySelector("[data-dictation-words]")!;
  const liveText = () => [...bar().querySelectorAll("[aria-live], [role='status'], [role='log'], [role='alert']")]
    .map((region) => (region.textContent ?? "").trim()).filter(Boolean);
  expect(partial.textContent).toBe("Check the clo");
  expect(liveRegion(partial)).toBeNull();
  expect(liveText()).not.toContain("Check the clo");

  voice.dictation = { phase: "idle", text: "Check the cloud line", seconds: 0, levels: [], final: "Check the cloud line" };
  draw();
  const announced = bar().querySelector("[data-dictation-final]")!;
  expect(announced.getAttribute("aria-live")).toBe("polite");
  expect(announced.textContent).toBe("Check the cloud line");
  expect(liveRegion(announced)).toBe(announced);
  expect(liveRegion(bar().querySelector("[data-dictation-words]"))).toBeNull();
  expect(liveText()).toEqual(["Check the cloud line"]);
});

it("still announces a call's phase after the bar stopped being one live region", () => {
  const { draw, node, connect } = mount();
  const call = connect();
  const status = () => node.querySelector("[data-bar-status]")!;
  expect(status().getAttribute("aria-live")).toBe("polite");
  expect(status().textContent).toBe("Connecting");
  call.phase = "listening";
  draw();
  expect(status().textContent).toBe("Listening");
  expect(status().textContent).not.toContain("Check");
});

it("shows the mic's words as they come and its time, as the large bar's field and chip did", () => {
  // D-20261217-018: nothing the large bar did is lost. Its field showed the words while the mic heard them (both
  // engines stream them) and its chip the time; the listening row shows both, Listening or Transcribing until a
  // word is there, the draft when the mic has none yet.
  const { voice, draw, node } = mount();
  const bar = () => node.querySelector<HTMLElement>("[data-point-bar]")!;
  const words = () => bar().querySelector("[data-dictation-words]")?.textContent;
  const time = () => bar().querySelector("[data-dictation-time]")?.textContent;
  voice.dictation = { phase: "recording", seconds: 0, levels: [] };
  draw();
  expect(words()).toBeUndefined();
  expect(bar().textContent).toContain("Listening");
  expect(time()).toBe("0:00");
  voice.dictation = { phase: "recording", text: "Check the", seconds: 3, levels: [] };
  draw();
  expect(words()).toBe("Check the");
  expect(bar().textContent).not.toContain("Listening");
  expect(time()).toBe("0:03");
  voice.dictation = { phase: "recording", text: "Check the cloud line", seconds: 65, levels: [] };
  draw();
  expect([words(), time()]).toEqual(["Check the cloud line", "1:05"]);
  // While the last words come in, the row says so until they are there, with no time, as the chip's spinner did.
  voice.dictation = { phase: "processing", text: "", seconds: 65, levels: [] };
  draw();
  expect(words()).toBeUndefined();
  expect(bar().textContent).toContain("Transcribing");
  expect(time()).toBeUndefined();
});

it("closes the bot list when a call starts, so no choice switches the bot during the call", () => {
  // D-20261217-018: the large bar's call took the whole bar, so its bot list could not stay open under a call. The
  // compact bar keeps its avatar row in a call: the list closes when the call starts and stays closed after it.
  const { view, draw, click, node, input, connect, voice } = mount();
  view.bots.push({ id: "b", name: "Finch", title: "", color: "blue" });
  draw();
  const finch = () => [...node.querySelectorAll("button")].find(button => button.textContent === "Finch");
  click('button[aria-label="Switch bot"]');
  expect(finch()).toBeTruthy();
  connect();
  expect(finch()).toBeUndefined();
  delete voice.call;
  draw();
  expect(finch()).toBeUndefined();
  expect(input).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "choose" }));
});

it("the bar's wave follows the call's live levels and the mic's, as the large bar's dots and meter did", () => {
  // D-20261217-018: nothing the large bar did is lost. Its call row drew the call's live dots and its dictation
  // chip the mic's meter; the compact bar's wave takes those levels whenever the page sends them.
  const { voice, draw, node, connect } = mount();
  const bars = () => [...node.querySelectorAll<HTMLElement>(".point-wave i")].map(bar => bar.style.transform);
  voice.dictation = { phase: "recording", seconds: 1, levels: [0, 0, 0, 0, 0, 0, 0, 0, 1] };
  draw();
  expect(bars()).toHaveLength(9);
  expect([bars()[0], bars()[8]]).toEqual(["scaleY(0.2)", "scaleY(1)"]);
  voice.dictation = { phase: "idle", seconds: 0, levels: [] };
  connect().phase = "listening";
  voice.dots = Array.from({ length: 16 }, (_, index) => index < 8 ? 0 : 0.5);
  draw();
  expect([bars()[0], bars()[8]]).toEqual(["scaleY(0.2)", "scaleY(0.6)"]);
});

it("drives the selected call, including interrupt, settings, writing and the reduced controls", () => {
  const { click, node, input, voice, connect, draw } = mount();
  click("form > button:last-child");
  expect(input).toHaveBeenCalledWith({ kind: "call", action: "start", botId: "a" });
  const call = connect();
  expect(node.textContent).toContain("Connecting");
  call.phase = "listening";
  draw();
  // 2026-12-17 (D-20261217-018): the call is the compact bar's listening row (wave, phase, mute, hang up), and
  // the rest of the call's controls hang under it: settings, writing and minimize.
  const bar = node.querySelector<HTMLElement>("[data-point-bar]")!;
  expect(bar.dataset.state).toBe("listening");
  expect(bar.querySelectorAll(".point-wave i")).toHaveLength(9);
  expect([...bar.querySelectorAll("[data-voice-mute], [data-voice-end]")]).toHaveLength(2);
  expect(node.querySelectorAll("[data-voice-controls] button")).toHaveLength(3);
  const action = (name: string) => expect(input).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "call", action: name, botId: "a" }));
  call.botAudible = true;
  call.phase = "speaking";
  draw();
  click("[data-voice-avatar]");
  action("interrupt");
  click("[data-voice-gear]");
  action("voices");
  expect(node.querySelector("[data-voice-gear]")?.getAttribute("aria-expanded")).toBe("true");
  expect(node.querySelector("[data-voice-list=voice]")).toBeTruthy();
  click("[data-voice-transcript-toggle]");
  const field = node.querySelector("input")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  click("[data-call-write] button");
  expect(input).toHaveBeenLastCalledWith({ kind: "callText", botId: "a", text: "Hello" });
  click("[data-voice-mute]");
  action("mute");
  call.muted = true;
  draw();
  expect(node.querySelector("[data-voice-mute]")?.getAttribute("aria-pressed")).toBe("true");
  // Escape dismisses the writing field before it can fold the call.
  const escape = () => flushSync(() => node.firstElementChild!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
  escape();
  expect(node.querySelector("input")).toBeNull();
  action("mute");
  click("[data-voice-gear]");
  escape();
  expect(node.querySelector("[data-voice-list=voice]")).toBeNull();
  action("voices");
  expect(node.textContent).toContain("Minimize");
  escape();
  expect(input).toHaveBeenLastCalledWith({ kind: "fold" });
  voice.folded = true;
  draw();
  click("[data-voice-mute]");
  action("unmute");
  click("[data-voice-end]");
  action("end");
  click("[aria-label='Expand the call']");
  expect(input).toHaveBeenLastCalledWith({ kind: "expand" });
});

it("keeps writing available on access errors and retries a lost call without a new start", () => {
  const { voice, node, draw, input, connect } = mount();
  voice.error = "No microphone";
  draw();
  expect(node.querySelector("[role=alert]")?.textContent).toBe(voice.error);
  expect(node.querySelector("input")?.readOnly).toBe(false);
  const call = connect();
  call.phase = "ended";
  call.note = "Connection lost";
  draw();
  expect(node.textContent).toContain(call.note);
  [...node.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click();
  expect(input).toHaveBeenCalledWith(expect.objectContaining({ action: "retry" }));
});

it("offers the microphone action beside the failure", () => {
  const { voice, draw, input, click } = mount();
  voice.error = "Microphone denied";
  voice.actions = ["microphone"];
  draw();
  click("[role=alert] button");
  expect(input).toHaveBeenCalledWith({ kind: "voiceHelp", action: "microphone", botId: "a" });
});

it("moves by the call bar's body, never by a chip or a slider, and the folded pill stays put", () => {
  const { node, input, voice, connect, draw, click } = mount();
  const pointer = (target: Element, type: string, x: number, y: number) => flushSync(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, screenX: x, screenY: y }));
  });
  const moves = () => input.mock.calls.map(([action]) => action).filter(action => action.kind === "grab" || action.kind === "move");
  voice.dictation = { phase: "recording", text: "Hello", seconds: 4, levels: [1] };
  draw();
  // 2026-12-17 (D-20261217-018): the dictation is the compact bar's listening row; its stop keeps its presses
  // as the composer's chip did.
  pointer(node.querySelector('button[aria-label="Stop dictation"]')!, "pointerdown", 5, 5);
  voice.dictation = { phase: "idle", seconds: 0, levels: [] };
  connect().phase = "listening";
  draw();
  const row = node.querySelector("[data-point-bar]")!;
  expect((node.firstElementChild as HTMLElement).style.cursor).toBe("grab");
  pointer(row.querySelector("button")!, "pointerdown", 5, 5);
  click("[data-voice-gear]");
  pointer(node.querySelector('[role="slider"]')!, "pointerdown", 5, 5);
  expect(moves()).toEqual([]);
  // The settings card scrolls, so it keeps its presses and shows no hand.
  expect(node.querySelector('[role="slider"]')!.closest(".overflow-auto")!.className).toContain("cursor-auto");
  pointer(row, "pointerdown", 400, 300);
  pointer(row, "pointermove", 420, 340);
  expect(moves()).toEqual([{ kind: "grab" }, { kind: "move" }]);
  pointer(row, "pointerup", 420, 340);
  voice.folded = true;
  draw();
  const pill = node.firstElementChild as HTMLElement;
  expect(pill.style.cursor).toBe("");
  pointer(pill.firstElementChild!, "pointerdown", 600, 20);
  pointer(pill.firstElementChild!, "pointermove", 700, 90);
  expect(moves()).toHaveLength(2);
});

it("reports the height of the root on screen when a call starts and ends, after the bar was moved", () => {
  // The fixture's observer keeps what it watches, so the test can ask which node is watched and change its height.
  const watching = new Set<{ targets: Element[]; report: () => void }>();
  vi.stubGlobal("ResizeObserver", class {
    private entry = { targets: [] as Element[], report: () => this.report([], this as never) };
    constructor(private report: ResizeObserverCallback) {}
    observe(target: Element) { this.entry.targets.push(target); watching.add(this.entry); }
    unobserve() {}
    disconnect() { watching.delete(this.entry); }
  });
  const { node, input, voice, connect, draw, click } = mount();
  const pointer = (type: string, x: number, y: number) => flushSync(() => {
    node.firstElementChild!.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, screenX: x, screenY: y }));
  });
  // One entry per watched node, true when it is the root on screen.
  const watched = () => [...watching].flatMap(entry => entry.targets).map(target => target === node.firstElementChild);
  const grow = (height: number) => {
    Object.defineProperty(node.firstElementChild!, "offsetHeight", { configurable: true, value: height });
    for (const entry of watching) if (entry.targets.includes(node.firstElementChild!)) entry.report();
  };
  pointer("pointerdown", 400, 300);
  pointer("pointermove", 450, 350);
  pointer("pointerup", 450, 350);
  expect(input.mock.calls.map(([action]) => action.kind)).toEqual(["grab", "move"]);
  const bar = node.firstElementChild!;
  expect(watched()).toEqual([true]);
  // Settings opened before any fold must still reach the shell, which holds the moved place.
  // 2026-12-17 (D-20261217-018): the call no longer draws a root of its own, it is the same compact bar: the root
  // on screen stays the bar's, and its height is what reaches the shell when the call starts and ends.
  connect().phase = "listening";
  draw();
  expect(node.firstElementChild).toBe(bar);
  click("[data-voice-gear]");
  expect(node.querySelector('[role="slider"]')).toBeTruthy();
  expect(watched()).toEqual([true]);
  grow(520);
  expect(input).toHaveBeenLastCalledWith({ kind: "size", height: 520, card: false });
  delete voice.call;
  draw();
  expect(node.firstElementChild).toBe(bar);
  expect(watched()).toEqual([true]);
  grow(112);
  expect(input).toHaveBeenLastCalledWith({ kind: "size", height: 112, card: false });
});
