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
  return { input, voice, draw, button, click, connect, node };
}
let cleanup: () => void;
afterEach(() => { cleanup?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
  expect(node.querySelector("[data-dictation-chip]")).toBeTruthy();
  expect(node.querySelector("input")?.value).toBe("Hello");
  now.mockReturnValue(3000);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "d" }));
  expect(input.mock.calls.at(-1)?.[0].action).toBe("stop");
  voice.dictation.phase = "idle";
  draw();
  expect(node.querySelector("input")?.value).toBe("Hello");
  expect(input.mock.calls.some(([a]) => a.kind === "send")).toBe(false);
});

it("drives the selected call, including interrupt, settings, writing and the reduced controls", () => {
  const { click, node, input, voice, connect, draw } = mount();
  click("form > button:last-child");
  expect(input).toHaveBeenCalledWith({ kind: "call", action: "start", botId: "a" });
  const call = connect();
  expect(node.textContent).toContain("Connecting");
  call.phase = "listening";
  draw();
  expect(node.querySelectorAll("[data-voice-controls] button")).toHaveLength(4);
  expect(node.querySelectorAll("[data-voice-wave-dot]")).toHaveLength(16);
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
  click("form button");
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
  pointer(node.querySelector("[data-dictation-chip]")!, "pointerdown", 5, 5);
  // A chip keeps its presses, so the bar shows no hand over it.
  expect(node.firstElementChild!.className).toContain("[&_[data-dictation-chip]]:cursor-auto");
  voice.dictation = { phase: "idle", seconds: 0, levels: [] };
  connect().phase = "listening";
  draw();
  const row = node.querySelector("[data-voice-pill-row]")!;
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
  // The call draws its own root: settings opened before any fold must still reach the shell, which holds the moved place.
  connect().phase = "listening";
  draw();
  expect(node.firstElementChild).not.toBe(bar);
  click("[data-voice-gear]");
  expect(node.querySelector('[role="slider"]')).toBeTruthy();
  expect(watched()).toEqual([true]);
  grow(520);
  expect(input).toHaveBeenLastCalledWith({ kind: "size", height: 520, card: false });
  const call = node.firstElementChild!;
  delete voice.call;
  draw();
  expect(node.firstElementChild).not.toBe(call);
  expect(watched()).toEqual([true]);
  grow(112);
  expect(input).toHaveBeenLastCalledWith({ kind: "size", height: 112, card: false });
});
