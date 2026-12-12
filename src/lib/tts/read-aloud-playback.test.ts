import { afterEach, describe, expect, it, vi } from "vitest";

import { ClipReadAloud } from "./read-aloud-playback";
import { matchReadWords, readWords, wordStarts } from "./read-aloud-timing";

class TestAudio {
  static latest: TestAudio;
  paused = true;
  duration = 8;
  currentTime = 0;
  playbackRate = 1;
  onloadedmetadata: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onended: (() => void) | null = null;
  constructor() { TestAudio.latest = this; }
  pause() { this.paused = true; }
  async play() { this.paused = false; }
  load() {}
  removeAttribute() {}
}

const blob = new Blob(["fixture"]);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("read-aloud timing", () => {
  it("uses character offsets when available and otherwise scales word weights to the actual audio length", () => {
    const words = readWords("Go to Nimbus.");
    expect(wordStarts(words, 8, [0.5, 0.7, 1, 1.3, 1.5, 2, 3, 3.2, 3.5, 4, 4.3, 4.8, 5])).toEqual([0.5, 1.3, 3]);
    expect(wordStarts(words, 8)).toEqual([0, 48 / 29, 96 / 29]);
    expect(wordStarts(words, 8, [0.5])).toEqual(wordStarts(words, 8));
  });

  it("maps the spoken words onto formatted text even when the TTS drops a visible identifier", () => {
    const spoken = readWords("Le billet est réglé. L’imprimante fonctionne.");
    const visible = ["Le", "billet", "48213", "est", "réglé", "L'imprimante", "fonctionne"];
    expect(matchReadWords(spoken, visible)).toEqual([0, 1, 3, 4, 5, 6]);
  });
});

describe("read-aloud playback", () => {
  it("keeps the payer while seeking between clips and reuses rendered audio on rewind", async () => {
    vi.stubGlobal("Audio", TestAudio);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const release = vi.spyOn(URL, "revokeObjectURL");
    const render = vi.fn(async (_text: string, _binding?: string) => ({ blob, binding: "fixture-binding" }));
    const playback = new ClipReadAloud(["Read this.", "Then this."], render, 2);
    playback.start();
    await vi.waitFor(() => expect(TestAudio.latest?.onloadedmetadata).toBeTypeOf("function"));
    TestAudio.latest.onloadedmetadata?.();
    await vi.waitFor(() => expect(playback.getSnapshot().status).toBe("playing"));
    playback.toggle();
    expect(playback.getSnapshot().status).toBe("paused");
    playback.changeSpeed(2);
    expect(TestAudio.latest.playbackRate).toBe(2);

    const first = TestAudio.latest;
    playback.seekWord(3);
    await vi.waitFor(() => expect(TestAudio.latest).not.toBe(first));
    TestAudio.latest.onloadedmetadata?.();
    await vi.waitFor(() => expect(playback.getSnapshot()).toMatchObject({ status: "playing", word: 3, speed: 2 }));
    expect(TestAudio.latest.currentTime).toBeGreaterThan(0);

    const second = TestAudio.latest;
    playback.seekWord(0);
    await vi.waitFor(() => expect(TestAudio.latest).not.toBe(second));
    TestAudio.latest.onloadedmetadata?.();
    expect(render.mock.calls).toEqual([["Read this."], ["Then this.", "fixture-binding"]]);
    playback.stop();
    await expect(playback.finished).resolves.toBeUndefined();
    expect(TestAudio.latest.paused).toBe(true);
    expect(release).toHaveBeenCalledTimes(3);
  });
});

it("follows system word boundaries and keeps the selected system voice when seeking", async () => {
  class TestUtterance {
    rate = 1;
    voice?: SpeechSynthesisVoice;
    onstart?: () => void;
    onboundary?: (event: Pick<SpeechSynthesisEvent, "charIndex" | "name">) => void;
    constructor(readonly text: string) {}
  }
  vi.stubGlobal("window", { SpeechSynthesisUtterance: TestUtterance });
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const speak = vi.fn<(utterance: TestUtterance) => void>();
  const synth = { speak, pause: vi.fn(), resume: vi.fn(), cancel: vi.fn() } as unknown as SpeechSynthesis;
  const voice = { name: "Nimbus" } as SpeechSynthesisVoice;
  const { SystemReadAloud } = await import("./read-aloud-system");
  const playback = new SystemReadAloud("Écoute cette réponse.", voice, synth);
  playback.start();
  const first = speak.mock.calls[0]![0];
  first.onstart?.();
  first.onboundary?.({ charIndex: 7, name: "word" });
  expect(playback.getSnapshot()).toMatchObject({ status: "playing", word: 1 });
  playback.toggle();
  first.onboundary?.({ charIndex: 13, name: "word" });
  expect(playback.getSnapshot()).toMatchObject({ status: "paused", word: 1 });
  playback.changeSpeed(1.5);
  playback.seekWord(2);
  expect(speak.mock.calls[1]![0]).toMatchObject({ text: "réponse.", rate: 1.5, voice });
  playback.stop();
  await expect(playback.finished).resolves.toBeUndefined();
  expect(synth.cancel).toHaveBeenCalledTimes(2);
});
