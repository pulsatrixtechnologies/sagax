// @vitest-environment happy-dom
import { createElement, useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { currentCall, endCall } from "@/lib/call";
import { INITIAL_CALL } from "@/lib/voice-mode/call-machine";
import { publishLiveCall, type LiveCallData } from "@/lib/voice-mode/live-call-store";
import { useQuickVoice } from "./useQuickVoice";
import { t } from "@/lib/i18n";

const status = vi.hoisted(() => ({ available: true, realtime: true }));
vi.mock("@/lib/voice-mode/api", async original => ({
  ...await original<typeof import("@/lib/voice-mode/api")>(),
  useVoiceModeCheck: () => ({ state: "ready", status }),
  refreshVoiceMode: vi.fn(),
}));
const session = { botId: "a", viewer: "one", threadId: "topic" };
let quick: ReturnType<typeof useQuickVoice>;
const snapshots: typeof quick.voice[] = [];
function Host() {
  quick = useQuickVoice(session);
  const { voice } = quick;
  useEffect(() => { snapshots.push(voice); }, [voice]);
  return null;
}
const send = vi.fn();
const start = () => flushSync(() => quick.handle({ kind: "call", action: "start", botId: "a" }, send));
let cleanup: () => void;
function mount() {
  const root = createRoot(document.createElement("div"));
  cleanup = () => root.unmount();
  flushSync(() => root.render(createElement(Host)));
}
afterEach(() => {
  cleanup();
  snapshots.length = 0;
  publishLiveCall(null);
  endCall();
  status.realtime = true;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function publish(overrides: Partial<LiveCallData>) {
  const data: LiveCallData = {
    botId: "a", startedAt: 1, state: { ...INITIAL_CALL, phase: "listening" },
    heard: "", caption: "", transcript: [], note: null, notice: null, metrics: {}, retry: vi.fn(),
    realtime: true, call: { enrolled: false, setMuted: vi.fn(), sendText: vi.fn(() => true),
      analysers: { mic: null, bot: null } } as unknown as LiveCallData["call"], ...overrides,
  };
  flushSync(() => publishLiveCall(data));
  return data;
}

it("starts the existing call for the chosen bot, remembers it and routes typing once per engine", () => {
  mount();
  start();
  expect(currentCall()).toBe("a");
  expect(localStorage.getItem("sagax.quickBar.bot.one")).toBe("a");
  const live = publish({});
  quick.handle({ kind: "call", botId: "b", action: "mute" }, send);
  expect(live.call.setMuted).not.toHaveBeenCalled();
  quick.handle({ kind: "call", botId: "a", action: "mute" }, send);
  expect(live.call.setMuted).toHaveBeenCalledWith(true);
  const words = { kind: "callText" as const, botId: "a", text: "Hello" };
  quick.handle(words, send);
  expect(live.call.sendText).toHaveBeenCalledExactlyOnceWith("Hello");
  expect(send).not.toHaveBeenCalled();
  publish({ realtime: false });
  quick.handle(words, send);
  expect(send).toHaveBeenCalledExactlyOnceWith("Hello");
});

it("keeps a refused account out of the engine and explains the existing fallback", () => {
  status.realtime = false;
  mount();
  start();
  expect(currentCall()).toBeNull();
  expect(quick.voice.error).toBe(t("quickBar.account"));
});

it("leaves the field available when microphone access fails", () => {
  mount();
  start();
  publish({ note: "Denied", noteCode: "microphone" });
  expect(quick.voice.error).toBe(t("quickBar.mic"));
  expect(currentCall()).toBeNull();
});

it("shows a dropped connection and retries through the current call", () => {
  vi.useFakeTimers();
  mount();
  start();
  const data = publish({ note: "Offline", noteCode: "dropped_network", state: { ...INITIAL_CALL, phase: "ended" } });
  expect(quick.voice.call?.note).toBe(t("quickBar.lost"));
  vi.advanceTimersByTime(3000);
  expect(data.retry).toHaveBeenCalledTimes(1);
});

it("announces the words the mic added once it stops, not each partial", () => {
  let transcript!: (line: { text: string; partial?: boolean }) => void;
  vi.stubGlobal("ogb", {
    platform: "darwin", speechStart: vi.fn(), speechStop: vi.fn(),
    onSpeechEnd: () => vi.fn(),
    onSpeechTranscript: (receive: typeof transcript) => { transcript = receive; return vi.fn(); },
  });
  status.available = false;
  try {
    mount();
    flushSync(() => quick.handle({ kind: "dictate", action: "start", text: "First", botId: "a" }, send));
    flushSync(() => transcript({ text: "sec", partial: true }));
    expect(quick.voice.dictation.text).toBe("First sec");
    expect(quick.voice.dictation.final).toBe("");
    flushSync(() => transcript({ text: "second", partial: true }));
    expect(quick.voice.dictation.final).toBe("");
    flushSync(() => quick.handle({ kind: "dictate", action: "cancel", botId: "a" }, send));
    expect(quick.voice.dictation.final).toBe("");
    flushSync(() => quick.handle({ kind: "dictate", action: "start", text: "First", botId: "a" }, send));
    flushSync(() => transcript({ text: "second", partial: true }));
    flushSync(() => quick.handle({ kind: "dictate", action: "stop", botId: "a" }, send));
    expect(quick.voice.dictation).toMatchObject({ phase: "idle", text: "First second", final: "second" });
  } finally {
    status.available = true;
  }
});

it("uses the native composer recorder when served locally and keeps a stopped transcript", () => {
  let transcript!: (line: { text: string }) => void;
  const speechStart = vi.fn();
  const speechStop = vi.fn();
  vi.stubGlobal("ogb", {
    platform: "darwin", speechStart, speechStop,
    onSpeechEnd: () => vi.fn(),
    onSpeechTranscript: (receive: typeof transcript) => { transcript = receive; return vi.fn(); },
  });
  status.available = false;
  try {
    mount();
    flushSync(() => quick.handle({ kind: "dictate", action: "start", text: "First", botId: "a" }, send));
    expect(speechStart).toHaveBeenCalledOnce();
    flushSync(() => transcript({ text: "second" }));
    flushSync(() => quick.handle({ kind: "dictate", action: "stop", botId: "a" }, send));
    expect(speechStop).toHaveBeenCalledOnce();
    expect(quick.voice.dictation).toMatchObject({ phase: "idle", text: "First second" });
    expect(send).not.toHaveBeenCalled();
  } finally {
    status.available = true;
  }
});

it.each(["payer_disabled", "perspicax_unreachable"] as const)("explains %s before starting", cause => {
  Object.assign(status, { realtime: false, available: false, refusal: { cause } });
  try {
    mount();
    start();
    expect(quick.voice.error).toBe(t(cause === "payer_disabled" ? "voiceMode.noAccess.disabled" : "voiceMode.noAccess.unreachable"));
    if (cause === "perspicax_unreachable") expect(quick.voice.actions).toContain("retry");
  } finally {
    Reflect.deleteProperty(status, "refusal");
    status.available = true;
  }
});

it("retains the live refusal and opens only the supplied key link", () => {
  const openExternal = vi.fn();
  vi.stubGlobal("ogb", { openExternal });
  mount();
  start();
  const keysUrl = "https://example.org/keys";
  publish({ refusal: { cause: "no_credentials", admin: true, keysUrl } });
  expect(quick.voice.error).toContain(t("voiceMode.noAccess.xaiKey"));
  expect(quick.voice.actions).toEqual(["open-connections", "add-key"]);
  quick.handle({ kind: "voiceHelp", botId: "a", action: "add-key" }, send);
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(keysUrl);
});

it("keeps the engine's explanation for a rejected key", () => {
  mount();
  start();
  publish({ noteCode: "dropped_key", note: "Key rejected" });
  expect(quick.voice.error).toBe("Key rejected");
  expect(currentCall()).toBeNull();
});

it("opens the microphone pane after a denial", () => {
  const permAct = vi.fn();
  vi.stubGlobal("ogb", { permAct });
  mount();
  start();
  publish({ noteCode: "microphone" });
  quick.handle({ kind: "voiceHelp", botId: "a", action: "microphone" }, send);
  expect(permAct).toHaveBeenCalledExactlyOnceWith("microphone");
});

it("includes the spending cap in the first snapshot that ends a call", () => {
  mount();
  start();
  publish({});
  snapshots.length = 0;
  publish({ note: "Spending cap reached", noteCode: "spend_cap", noteRetry: false });
  expect(snapshots.find(view => !view.call)?.error).toBe("Spending cap reached");
});
