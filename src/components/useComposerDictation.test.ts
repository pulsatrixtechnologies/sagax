// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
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

it.each([
  ["NotFoundError", "call.live.micMissing"],
  ["NotAllowedError", "composer.dictation.permission"],
] as const)("explains a microphone failure (%s)", async (reason, message) => {
  vi.mocked(openPreferredMicrophone).mockRejectedValueOnce(new DOMException("", reason));
  vi.stubGlobal("WebSocket", ListenSocket);
  const root = createRoot(document.createElement("div"));
  let mic!: ReturnType<typeof useComposerDictation>;
  function Recorder() {
    mic = useComposerDictation({ engine: "xai", botId: "b-1", text: "", editText: vi.fn() });
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Recorder)));
    await mic.start();
    await vi.waitFor(() => expect(mic.error).toBe(t(message)));
    expect(mic.phase).toBe("idle");
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});

// #10569: the streamed words never pass the upload route, so the person's
// choice is applied where they join the field.
const EN = { language: "en", heardPartial: "Um so the uh", heard: "Um so the uh server is down." };
// Auto-detect with no language announced: a real word of any language stays,
// whatever other words stand beside it.
const KEPT = [
  "We weten dat er iets is",
  "Han er i byen for at købe mad",
  "Det er for sent i dag",
  "Um acht Uhr läuft This Is Us",
  "Was will er um acht Uhr?",
  "Tem um meeting with the team",
  "No heu vist que va ploure?",
  "Heu, tu viens, hum, demain?",
  "The meeting is over er kommt um acht Uhr",
];
// A French browser does not make the words French.
const KEPT_ON_FRENCH = ["No heu vist que va ploure?", "The servers hum all night"];
it.each<{ language: string; prefix?: string; announced?: string; locale?: string; heardPartial: string; heard: string; removeFillers?: boolean; partial: string; final: string }>([
  { language: "en", prefix: "the server is,", heardPartial: "um, do", heard: "um, down", partial: "the server is do", final: "the server is down" },
  { language: "fr", prefix: "On est 5,", heardPartial: "euh, 6", heard: "euh, 6.", partial: "On est 5, 6", final: "On est 5, 6." },
  { language: "en", prefix: "the server is,", heardPartial: "Um, down", heard: "Um, down.", removeFillers: false, partial: "the server is, Um, down", final: "the server is, Um, down." },
  { ...EN, removeFillers: undefined, partial: "So the", final: "So the server is down." },
  { ...EN, removeFillers: true, partial: "So the", final: "So the server is down." },
  { ...EN, removeFillers: false, partial: "Um so the uh", final: "Um so the uh server is down." },
  { ...EN, language: "auto", announced: "en-US", removeFillers: true, partial: "So the", final: "So the server is down." },
  { ...EN, language: "auto", removeFillers: true, partial: "Um so the", final: "Um so the server is down." },
  { language: "auto", announced: "fr", heardPartial: "Heu, demain", heard: "Heu, demain", removeFillers: true, partial: "Demain", final: "Demain" },
  ...KEPT.map((heard) => ({ language: "auto", heardPartial: heard, heard, removeFillers: true, partial: heard, final: heard })),
  ...KEPT_ON_FRENCH.map((heard) => ({ language: "auto", locale: "fr-CA", heardPartial: heard, heard, removeFillers: true, partial: heard, final: heard })),
  { language: "auto", heardPartial: "Tu viens, eu", heard: "Tu viens, euh?", removeFillers: undefined, partial: "Tu viens, eu", final: "Tu viens?" },
  { language: "auto", heardPartial: "Tu viens, eu", heard: "Tu viens, euh?", removeFillers: false, partial: "Tu viens, eu", final: "Tu viens, euh?" },
  { language: "de", heardPartial: "Er kommt um", heard: "Er kommt um acht Uhr", removeFillers: true, partial: "Er kommt um", final: "Er kommt um acht Uhr" },
  { language: "fr", heardPartial: "le, euh,", heard: "le, euh, billet", removeFillers: true, partial: "le", final: "le billet" },
])("writes the streamed words by the person's filler choice ($language, announced=$announced, locale=$locale, removeFillers=$removeFillers): $heard", async ({ language, prefix, announced, locale = "en-US", heardPartial, heard, removeFillers, partial, final }) => {
  localStorage.clear();
  vi.stubGlobal("navigator", { language: locale });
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

    if (prefix) socket.say({ type: "transcript", text: prefix, language: announced, final: true, speechFinal: false });
    socket.say({ type: "transcript", text: heardPartial, language: announced, final: false, speechFinal: false });
    expect(editText).toHaveBeenLastCalledWith(`Note: ${partial}`);

    flushSync(() => mic.stop());
    await vi.waitFor(() => expect(socket.sent.some((line) => line.includes("finalize"))).toBe(true));
    socket.say({ type: "transcript", text: heard, language: announced, final: true, speechFinal: true });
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
  setDictationLanguage("en"); // for the providers: the Mac's recognizer never reads it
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
