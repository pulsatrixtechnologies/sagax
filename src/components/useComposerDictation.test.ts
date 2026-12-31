// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { openPreferredMicrophone } from "@/lib/audio-input";
import { setDictationLanguage } from "@/lib/composer-voice";
import { writeVoiceModeSettings } from "@/lib/voice-mode/settings";
import { useComposerDictation } from "./useComposerDictation";

vi.mock("@/lib/audio-input", () => ({ openPreferredMicrophone: vi.fn().mockRejectedValue(new Error("no meter")) }));
const microphone = vi.hoisted(() => ({ frame: (_frame: Float32Array) => {} }));
vi.mock("@/lib/voice-mode/capture-worklet", () => ({
  attachVoiceCapture: async (_context: unknown, _source: unknown, onFrame: (frame: Float32Array) => void) => {
    microphone.frame = onFrame;
    return { disconnect: () => {} };
  },
}));

it("holds the screen during recording and releases a late lock after cancellation", async () => {
  const release = vi.fn(async () => {});
  const request = vi.fn(async () => ({ release }));
  vi.stubGlobal("navigator", { wakeLock: { request } });
  vi.stubGlobal("ogb", {
    onSpeechTranscript: () => vi.fn(), onSpeechEnd: () => vi.fn(), speechStart: vi.fn(), speechStop: vi.fn(),
  });
  const root = createRoot(document.createElement("div"));
  let mic!: ReturnType<typeof useComposerDictation>;
  function Recorder() {
    mic = useComposerDictation({ engine: "native", text: "", editText: vi.fn() });
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Recorder)));
    expect(request).not.toHaveBeenCalled();
    flushSync(() => { void mic.start(); });
    expect(request).toHaveBeenCalledExactlyOnceWith("screen");
    flushSync(() => mic.cancel());
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});

/** The listen socket's page side (GET /voice/listen). */
class ListenSocket extends EventTarget {
  static last: ListenSocket;
  readyState = 1;
  binaryType = "";
  sent: string[] = [];
  constructor(readonly url: string) {
    super();
    ListenSocket.last = this;
  }
  send(data: unknown) { if (typeof data === "string") this.sent.push(data); }
  close() { this.readyState = 3; }
  say(frame: Record<string, unknown>) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }
}

// #10569: the streamed words never pass the upload route, so the person's
// choice is applied where they join the field.
const EN = { language: "en", heardPartial: "Um so the uh", heard: "Um so the uh server is down." };
it.each([
  { ...EN, removeFillers: undefined, partial: "So the", final: "So the server is down." },
  { ...EN, removeFillers: true, partial: "So the", final: "So the server is down." },
  { ...EN, removeFillers: false, partial: "Um so the uh", final: "Um so the uh server is down." },
  // Only the longer hypothesis has enough evidence to identify English.
  { ...EN, language: "auto", removeFillers: undefined, partial: "Um so the", final: "So the server is down." },
  { language: "auto", heardPartial: "So, um, the server is, er, down.", heard: "So, um, the server is, er, down. We restart it.", removeFillers: true, partial: "So the server is down.", final: "So the server is down. We restart it." },
  { language: "auto", heardPartial: "Heu, tu viens", heard: "Heu, tu viens, hum, demain?", removeFillers: true, partial: "Tu viens", final: "Tu viens demain?" },
  { language: "auto", heardPartial: "Was will er", heard: "Was will er um acht Uhr?", removeFillers: true, partial: "Was will er", final: "Was will er um acht Uhr?" },
  { language: "auto", heardPartial: "Er kommt um", heard: "Er kommt um acht Uhr", removeFillers: true, partial: "Er kommt um", final: "Er kommt um acht Uhr" },
  { language: "auto", heardPartial: "um casa", heard: "um casa e um carro", removeFillers: true, partial: "um casa", final: "um casa e um carro" },
  { language: "auto", heardPartial: "um", heard: "um er", removeFillers: true, partial: "um", final: "um er" },
  { language: "auto", heardPartial: "Um, can you help?", heard: "Um, can you help? Er kommt um acht Uhr", removeFillers: true, partial: "Can you help?", final: "Can you help? Er kommt um acht Uhr" },
  { language: "auto", heardPartial: "Tu viens, eu", heard: "Tu viens, euh?", removeFillers: undefined, partial: "Tu viens, eu", final: "Tu viens?" },
  { language: "auto", heardPartial: "Tu viens, eu", heard: "Tu viens, euh?", removeFillers: false, partial: "Tu viens, eu", final: "Tu viens, euh?" },
  { language: "de", heardPartial: "Er kommt um", heard: "Er kommt um acht Uhr", removeFillers: true, partial: "Er kommt um", final: "Er kommt um acht Uhr" },
  { language: "fr", heardPartial: "le, euh,", heard: "le, euh, billet", removeFillers: true, partial: "le", final: "le billet" },
])("writes the streamed words by the person's filler choice ($language, removeFillers=$removeFillers): $heard", async ({ language, heardPartial, heard, removeFillers, partial, final }) => {
  localStorage.clear();
  vi.stubGlobal("navigator", { language: "en-US" });
  setDictationLanguage(language);
  if (removeFillers !== undefined) writeVoiceModeSettings({ removeFillers });
  vi.mocked(openPreferredMicrophone).mockResolvedValueOnce({ getTracks: () => [] } as unknown as MediaStream);
  vi.stubGlobal("WebSocket", ListenSocket);
  vi.stubGlobal("AudioContext", class {
    sampleRate = 16_000;
    createMediaStreamSource() { return { disconnect: () => {} }; }
    async close() {}
  });
  const editText = vi.fn();
  const root = createRoot(document.createElement("div"));
  let mic!: ReturnType<typeof useComposerDictation>;
  function Recorder() {
    mic = useComposerDictation({ engine: "xai", botId: "b-1", text: "Note:", editText });
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Recorder)));
    void mic.start();
    const socket = ListenSocket.last;
    socket.say({ type: "ready" });
    await vi.waitFor(() => expect(mic.phase).toBe("recording"));
    microphone.frame(new Float32Array(512).fill(0.1));

    socket.say({ type: "transcript", text: heardPartial, final: false, speechFinal: false });
    expect(editText).toHaveBeenLastCalledWith(`Note: ${partial}`);

    flushSync(() => mic.stop());
    await vi.waitFor(() => expect(socket.sent.some((line) => line.includes("finalize"))).toBe(true));
    socket.say({ type: "transcript", text: heard, final: true, speechFinal: true });
    await vi.waitFor(() => expect(mic.phase).toBe("idle"));
    expect(editText).toHaveBeenLastCalledWith(`Note: ${final}`);
  } finally {
    root.unmount();
    setDictationLanguage("auto");
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

it.each([
  { language: "en-US", heard: "Um so the server is down", removeFillers: true, text: "So the server is down" },
  { language: "en-US", heard: "Um so the server is down", removeFillers: false, text: "Um so the server is down" },
  { language: "de-DE", heard: "Er kommt um acht Uhr", removeFillers: true, text: "Er kommt um acht Uhr" },
  { language: undefined, heard: "Um casa e um carro", removeFillers: true, text: "Um casa e um carro" },
])("applies the same choice to the Mac's own dictation ($language, removeFillers=$removeFillers): $heard", ({ language, heard, removeFillers, text }) => {
  localStorage.clear();
  writeVoiceModeSettings({ removeFillers });
  let hear!: (line: { text: string; language?: string }) => void;
  vi.stubGlobal("ogb", {
    onSpeechTranscript: (cb: typeof hear) => { hear = cb; return vi.fn(); }, onSpeechEnd: () => vi.fn(), speechStart: vi.fn(), speechStop: vi.fn(),
  });
  const editText = vi.fn();
  const root = createRoot(document.createElement("div"));
  let mic!: ReturnType<typeof useComposerDictation>;
  function Recorder() {
    mic = useComposerDictation({ engine: "native", text: "", editText });
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Recorder)));
    flushSync(() => { void mic.start(); });
    hear({ text: heard, language });
    expect(editText).toHaveBeenLastCalledWith(text);
  } finally {
    root.unmount();
    setDictationLanguage("auto");
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
