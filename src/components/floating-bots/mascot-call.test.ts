import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { currentCall, endCall, startCall } from "@/lib/call";
import { liveCallNow, publishLiveCall, retractLiveCall, type LiveCallData } from "@/lib/voice-mode/live-call-store";
import type { VoiceCall } from "@/lib/voice-mode/call";
import { callLevels, subscribeCallLevels } from "@/lib/voice-mode/call-levels";
import { DEFAULT_CALL_SETTINGS } from "@/lib/voice-mode/call-settings";
import { DEFAULT_VOICE_MODE_SETTINGS } from "../../../shared/voice-mode";
import { Balloon } from "./Balloon";
import { FloatingBotView } from "./FloatingBotView";
import { MascotCallCardView, MascotCallPill, pushLevel } from "./MascotCall";
import { callPose, mascotCallSnapshot, NO_PANEL, runMascotCallEvent, type MascotCallDeps } from "./mascot-call";
import { isFloatingEvent, mascotFields, type FloatingCall, type FloatingSnapshot } from "./protocol";

function fakeCall(enrolled = false) {
  const analyser = (level: number) => ({ getByteTimeDomainData: (data: Uint8Array) => data.fill(128 + Math.round(level * 127)) });
  return {
    setMuted: vi.fn(),
    hold: vi.fn(),
    resume: vi.fn(),
    interrupt: vi.fn(),
    pushToTalk: vi.fn(),
    forgetVoice: vi.fn(),
    enrolled,
    analysers: { bot: analyser(0.3), mic: analyser(0.1) },
  } as unknown as VoiceCall & { setMuted: ReturnType<typeof vi.fn>; interrupt: ReturnType<typeof vi.fn> };
}

function liveFor(botId: string, phase: LiveCallData["state"]["phase"] = "listening", call = fakeCall()): LiveCallData {
  return {
    botId,
    call,
    state: { phase, muted: false, botBusy: false, botAudible: phase === "speaking", ducked: false, duplex: false, backgroundWork: false },
    startedAt: 1_000,
    heard: "what I am saying",
    caption: "what the bot says",
    note: null,
    notice: null,
    transcript: [{ id: "m1", who: "you", text: "Hello" }, { id: "m2", who: "bot", text: "Hi there", interrupted: true }],
    metrics: {},
    retry: vi.fn(),
  };
}

function deps(over: Partial<MascotCallDeps> = {}): MascotCallDeps & { closeBalloon: ReturnType<typeof vi.fn> } {
  return {
    available: true,
    live: liveCallNow(),
    current: currentCall,
    start: startCall,
    end: endCall,
    closeBalloon: vi.fn(),
    voices: vi.fn(),
    preview: vi.fn(),
    enroll: vi.fn(),
    forget: vi.fn(),
    writeSettings: vi.fn(),
    writeCallSettings: vi.fn(),
    ...over,
  } as MascotCallDeps & { closeBalloon: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  vi.stubGlobal("window", { ogb: { speechStop: vi.fn(async () => {}) } });
});
afterEach(() => {
  endCall();
  const live = liveCallNow();
  if (live) retractLiveCall(live.call);
  vi.unstubAllGlobals();
});

describe("a voice call with the desktop mascot", () => {
  it("starts the app's call for its bot from the mascot and closes the balloon; ends it the same way", () => {
    const d = deps();
    runMascotCallEvent("bot_a", "start", {}, d);
    expect(currentCall()).toBe("bot_a");
    expect(d.closeBalloon).toHaveBeenCalledOnce();
    runMascotCallEvent("bot_a", "end", {}, deps());
    expect(currentCall()).toBeNull();
  });

  it("starts nothing where voice mode does not serve the bot", () => {
    runMascotCallEvent("bot_a", "start", {}, deps({ available: false }));
    expect(currentCall()).toBeNull();
  });

  it("keeps one call at a time across the app and the mascots", () => {
    // a call in the app with one bot, then the mascot of another calls
    startCall("bot_app");
    runMascotCallEvent("bot_mascot", "start", {}, deps());
    expect(currentCall()).toBe("bot_mascot");
    // the mascot's end never hangs up another bot's call
    runMascotCallEvent("bot_app", "end", {}, deps());
    expect(currentCall()).toBe("bot_mascot");
    // a call started in the app takes the line back
    startCall("bot_app");
    expect(currentCall()).toBe("bot_app");
  });

  it("drives only the call with its own bot", () => {
    const call = fakeCall();
    startCall("bot_a");
    publishLiveCall(liveFor("bot_a", "speaking", call));
    runMascotCallEvent("bot_a", "mute", {}, deps());
    runMascotCallEvent("bot_a", "interrupt", {}, deps());
    expect(call.setMuted).toHaveBeenCalledWith(true);
    expect(call.interrupt).toHaveBeenCalledOnce();
    // another mascot's window cannot touch it
    runMascotCallEvent("bot_b", "mute", {}, deps());
    runMascotCallEvent("bot_b", "hold", {}, deps());
    expect(call.setMuted).toHaveBeenCalledOnce();
    expect(call.hold).not.toHaveBeenCalled();
    const d = deps();
    runMascotCallEvent("bot_a", "settings", { patch: { voice: "eve" } }, d);
    expect(d.writeSettings).toHaveBeenCalledWith({ voice: "eve" });
  });

  it("shows the app's call on the mascot, in sync with it", () => {
    const live = liveFor("bot_a", "hearing", fakeCall(true));
    const shown = mascotCallSnapshot(live, NO_PANEL, DEFAULT_VOICE_MODE_SETTINGS, DEFAULT_CALL_SETTINGS);
    expect(shown).toMatchObject({ phase: "hearing", line: "what I am saying", startedAt: 1_000, push: false, enrollment: { state: "enrolled" } });
    expect(shown.transcript).toEqual([{ id: "m1", who: "you", text: "Hello" }, { id: "m2", who: "bot", text: "Hi there", interrupted: true }]);
    expect(mascotCallSnapshot(liveFor("bot_a", "speaking"), NO_PANEL, DEFAULT_VOICE_MODE_SETTINGS, { ...DEFAULT_CALL_SETTINGS, input: "push" })).toMatchObject({ line: "what the bot says", push: true, botAudible: true });
    // the store is the one source: what the engine publishes is what the mascot gets
    publishLiveCall(live);
    expect(liveCallNow()).toBe(live);
    retractLiveCall(fakeCall());
    expect(liveCallNow()).toBe(live);
    retractLiveCall(live.call);
    expect(liveCallNow()).toBeNull();
  });

  it("sends the levels of both sides, quiet on hold or muted", () => {
    const data = new Uint8Array(64);
    const levels = callLevels(liveFor("bot_a", "speaking"), data);
    expect(levels.bot).toBeGreaterThan(levels.mic);
    expect(callLevels(liveFor("bot_a", "held"), data)).toEqual({ bot: 0, mic: 0 });
    const muted = liveFor("bot_a");
    muted.state = { ...muted.state, muted: true };
    expect(callLevels(muted, data).mic).toBe(0);
    expect(pushLevel([0.1, 0.2, 0.3], 0.9, 3)).toEqual([0.2, 0.3, 0.9]);
  });

  it("samples the matching call once for all its surfaces and clears the levels when it ends", () => {
    vi.useFakeTimers();
    const call = fakeCall();
    const sample = vi.spyOn(call.analysers.bot!, "getByteTimeDomainData");
    const row = vi.fn();
    const chip = vi.fn();
    const other = vi.fn();
    const stops = [subscribeCallLevels("bot_a", row), subscribeCallLevels("bot_a", chip), subscribeCallLevels("bot_b", other)];
    try {
      vi.advanceTimersByTime(100);
      expect(sample).not.toHaveBeenCalled();
      publishLiveCall(liveFor("bot_a", "speaking", call));
      vi.advanceTimersByTime(50);
      expect(sample).toHaveBeenCalledOnce();
      expect(row).toHaveBeenCalledOnce();
      expect(chip).toHaveBeenCalledWith(row.mock.calls[0]![0]);
      expect(other).not.toHaveBeenCalled();

      publishLiveCall(null);
      expect(row).toHaveBeenLastCalledWith({ bot: 0, mic: 0 });
      expect(chip).toHaveBeenLastCalledWith({ bot: 0, mic: 0 });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      stops.forEach((stop) => stop());
      publishLiveCall(null);
      vi.useRealTimers();
    }
  });

  it("takes only known call actions back from a window", () => {
    expect(isFloatingEvent({ type: "call", action: "start" })).toBe(true);
    expect(isFloatingEvent({ type: "call", action: "dial-911" })).toBe(false);
  });
});

const CALL: FloatingCall = {
  phase: "speaking",
  muted: false,
  botAudible: true,
  push: false,
  startedAt: Date.now() - 65_000,
  line: "Here is the answer",
  transcript: [{ id: "m1", who: "you", text: "What time is it?" }],
  note: null,
  notice: null,
  settings: DEFAULT_VOICE_MODE_SETTINGS,
  callSettings: DEFAULT_CALL_SETTINGS,
  voices: [{ id: "eve", label: "Eve" }],
  voicesError: null,
  enrollment: { state: "none" },
  previewing: null,
};

function snapshot(over: Partial<FloatingSnapshot> = {}): FloatingSnapshot {
  return {
    v: 1, id: "bot_a", name: "Sagax", label: "Sagax", color: "green", skin: "none", avatar: null, pose: "speak", reduced: false, retro: false,
    sparkle: 0, locale: "en", menu: [], balloon: null, ...mascotFields({}), hints: { mood: "", working: "", call: "Call Sagax" }, ...over,
  };
}

describe("the mascot's call pill", () => {
  it("is a short row under the mascot: the time, Mic and a red End, without the settings form", () => {
    const html = renderToStaticMarkup(createElement(MascotCallPill, { call: CALL, name: "Sagax", card: null, onCard: () => undefined, onEvent: () => undefined, hover: () => undefined }));
    for (const part of ["data-voice-timer", "data-voice-mute", "data-voice-end", "bg-danger", 'data-voice-phase="speaking"']) expect(html).toContain(part);
    expect(html).not.toContain("data-voice-waveform");
    expect(html).not.toContain("data-voice-gear");
    expect(html).not.toContain("data-voice-transcript-toggle");
    expect(html).not.toContain("data-voice-ptt");
    expect(renderToStaticMarkup(createElement(MascotCallPill, { call: { ...CALL, push: true }, name: "Sagax", card: null, onCard: () => undefined, onEvent: () => undefined, hover: () => undefined }))).toContain("data-voice-ptt");
  });

  it("does not cover the window with the settings form; a note still shows", () => {
    const settings = renderToStaticMarkup(createElement(MascotCallCardView, { call: CALL, name: "Sagax", card: "settings", onEvent: () => undefined, hover: () => undefined }));
    expect(settings).not.toContain("data-voice-call-settings");
    const noted = renderToStaticMarkup(createElement(MascotCallCardView, { call: { ...CALL, note: "The microphone is busy" }, name: "Sagax", card: null, onEvent: () => undefined, hover: () => undefined }));
    expect(noted).toContain("The microphone is busy");
    expect(noted).toContain("Try again");
    // a voice failure: its reason, no button that would do nothing
    const voice = renderToStaticMarkup(createElement(MascotCallCardView, { call: { ...CALL, note: "xAI voice is busy right now.", noteRetry: false }, name: "Sagax", card: null, onEvent: () => undefined, hover: () => undefined }));
    expect(voice).toContain("xAI voice is busy right now.");
    expect(voice).not.toContain("Try again");
  });

  it("stands under the mascot, which takes its call pose; the balloon offers the call", () => {
    const html = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({ call: CALL }), onEvent: () => undefined, mover: { coords: "screen", moveBy: () => undefined, moved: () => undefined } }));
    expect(html).toContain('data-call="speaking"');
    expect(html).toContain("fb-call-pill");
    const muted = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({ call: { ...CALL, muted: true } }), onEvent: () => undefined, mover: { coords: "screen", moveBy: () => undefined, moved: () => undefined } }));
    expect(muted).toContain('data-call="quiet"');
    const balloon = { kind: "chat" as const, text: "Hi", streaming: false, truncated: false, open: "Open", close: "Close", input: null };
    const props = { botId: "bot_a", name: "Sagax", balloon, retro: false, side: { below: false, right: false }, room: { x: 0, y: 0, w: 480, h: 400 }, onEvent: () => undefined, hover: () => undefined, pinLabel: "" };
    expect(renderToStaticMarkup(createElement(Balloon, { ...props, callLabel: "Call Sagax" }))).toContain('aria-label="Call Sagax"');
    expect(renderToStaticMarkup(createElement(Balloon, props))).not.toContain("data-call-start");
  });

  it("each phase takes one of the mascot's poses; its own celebration or alert wins while listening", () => {
    expect(callPose("speaking", "idle")).toBe("speak");
    expect(callPose("thinking", "celebrate")).toBe("think");
    expect(callPose("held", "idle")).toBe("sleep");
    // a bot that waits for the person does not doze on hold (#11390)
    expect(callPose("held", "alert")).toBe("alert");
    // whatever set the wait, and an alert that is no wait (a failed send) dozes (#11747)
    expect(callPose("held", "idle", true)).toBe("alert");
    expect(callPose("held", "alert", false)).toBe("sleep");
    expect(callPose("listening", "think")).toBe("idle");
    expect(callPose("hearing", "alert")).toBe("alert");
    expect(callPose("connecting", "celebrate")).toBe("celebrate");
  });

  it("captions beside the mascot follow the call settings' switch, with the phase's chip", () => {
    expect(mascotCallSnapshot(liveFor("bot_a", "speaking"), NO_PANEL, DEFAULT_VOICE_MODE_SETTINGS, DEFAULT_CALL_SETTINGS).captions).toBe(true);
    expect(mascotCallSnapshot(liveFor("bot_a", "speaking"), NO_PANEL, DEFAULT_VOICE_MODE_SETTINGS, { ...DEFAULT_CALL_SETTINGS, captions: false }).captions).toBe(false);
    const mover = { coords: "screen" as const, moveBy: () => undefined, moved: () => undefined };
    const html = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({ call: { ...CALL, captions: true } }), onEvent: () => undefined, mover }));
    expect(html).toContain("data-voice-captions");
    expect(html).toContain("data-caption-chip");
    expect(html).toContain("data-caption-line");
    const off = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({ call: { ...CALL, captions: false } }), onEvent: () => undefined, mover }));
    expect(off).toContain("data-caption-chip");
    expect(off).not.toContain("data-caption-line");
  });

  it("no column of buttons stands beside the character; the activity card opens on its snapshot", () => {
    const mover = { coords: "screen" as const, moveBy: () => undefined, moved: () => undefined };
    const html = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({}), onEvent: () => undefined, mover }));
    expect(html).not.toContain("fb-controls");
    expect(html).not.toContain('role="toolbar"');
    const tray = renderToStaticMarkup(createElement(FloatingBotView, { snapshot: snapshot({ tray: { loading: false, items: [{ id: "a0", kind: "approval", title: "Needs you: click", detail: "Export", canStop: true, canOpen: true }] } }), onEvent: () => undefined, mover }));
    expect(tray).toContain("data-tray-allow");
    expect(tray).toContain("data-tray-stop");
    expect(tray).toContain("Needs you: click");
  });

  it("the window's new events are understood by the brain", () => {
    expect(isFloatingEvent({ type: "tray", open: true })).toBe(true);
    expect(isFloatingEvent({ type: "tray" })).toBe(false);
    expect(isFloatingEvent({ type: "work", action: "allow", id: "a0" })).toBe(true);
    expect(isFloatingEvent({ type: "work", action: "allow", id: "thread:1" })).toBe(false);
  });
});
