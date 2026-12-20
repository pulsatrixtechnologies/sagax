// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useVoiceNoteRecorder } from "./useVoiceNoteRecorder";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/composer-attachments", () => ({ fileAttachmentFromFile: upload }));
vi.mock("@/lib/audio-input", () => ({
  openPreferredMicrophone: async () => ({ getTracks: () => [] }),
}));
vi.mock("@/lib/voice-mode/capture-worklet", () => ({
  attachVoiceCapture: async (_context: unknown, _source: unknown, receive: (frame: Float32Array) => void) => {
    for (let i = 0; i < 32; i++) receive(new Float32Array(1000).fill(i / 200));
    return { disconnect: vi.fn() };
  },
}));

it("reviews locally, discards without uploading and retries the same audio without dictation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("AudioContext", class {
    sampleRate = 16000;
    createMediaStreamSource() { return { disconnect: vi.fn() }; }
    async close() {}
  });
  const ready = vi.fn();
  let mic!: ReturnType<typeof useVoiceNoteRecorder>;
  function Harness() {
    mic = useVoiceNoteRecorder({ review: true, transcribe: false, onReady: ready });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(Harness)));
    await act(() => mic.start());
    await act(() => mic.finish());
    expect(mic.phase).toBe("preview");
    expect(mic.preview?.durationMs).toBe(2000);
    expect(mic.preview?.bars[31]).toBeGreaterThan(mic.preview!.bars[0]!);
    act(() => mic.cancel());
    expect(mic.preview).toBeNull();
    expect(upload).not.toHaveBeenCalled();
    await act(() => mic.start());
    await act(() => mic.finish());
    const file = mic.preview!.file;
    expect(file.type).toBe("audio/wav");
    upload.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ kind: "file" });
    await act(() => mic.sendPreview());
    expect(mic.preview?.file).toBe(file);
    expect(ready).not.toHaveBeenCalled();
    await act(async () => { await Promise.all([mic.sendPreview(), mic.sendPreview()]); });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledWith({ attachment: { kind: "file" }, transcript: "", durationMs: 2000 });
    expect(mic.phase).toBe("idle");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
