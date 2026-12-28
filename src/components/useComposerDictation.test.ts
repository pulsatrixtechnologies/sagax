// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { openPreferredMicrophone } from "@/lib/audio-input";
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
it.each([
  { removeFillers: undefined, partial: "So the", final: "So the server is down." },
  { removeFillers: true, partial: "So the", final: "So the server is down." },
  { removeFillers: false, partial: "Um so the uh", final: "Um so the uh server is down." },
])("writes the streamed words by the person's filler choice (removeFillers=$removeFillers)", async ({ removeFillers, partial, final }) => {
  localStorage.clear();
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

    socket.say({ type: "transcript", text: "Um so the uh", final: false, speechFinal: false });
    expect(editText).toHaveBeenLastCalledWith(`Note: ${partial}`);

    flushSync(() => mic.stop());
    await vi.waitFor(() => expect(socket.sent.some((line) => line.includes("finalize"))).toBe(true));
    socket.say({ type: "transcript", text: "Um so the uh server is down.", final: true, speechFinal: true });
    await vi.waitFor(() => expect(mic.phase).toBe("idle"));
    expect(editText).toHaveBeenLastCalledWith(`Note: ${final}`);
  } finally {
    root.unmount();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

it.each([
  { removeFillers: true, text: "So the server is down" },
  { removeFillers: false, text: "Um so the server is down" },
])("applies the same choice to the Mac's own dictation (removeFillers=$removeFillers)", ({ removeFillers, text }) => {
  localStorage.clear();
  writeVoiceModeSettings({ removeFillers });
  let hear!: (line: { text: string }) => void;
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
    hear({ text: "Um so the server is down" });
    expect(editText).toHaveBeenLastCalledWith(text);
  } finally {
    root.unmount();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
