// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useComposerDictation } from "./useComposerDictation";

vi.mock("@/lib/audio-input", () => ({ openPreferredMicrophone: vi.fn().mockRejectedValue(new Error("no meter")) }));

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
