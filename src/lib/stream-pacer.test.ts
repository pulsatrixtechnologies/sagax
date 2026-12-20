import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PACE_BURST_CHARS,
  PACE_STALE_FRAME_MS,
  cutFrom,
  nextPacedLength,
  readPacedLiveText,
  resetLivePace,
  subscribeLivePace,
  wordBoundary,
} from "./stream-pacer";

describe("word and cut", () => {
  it("keeps a short reply with no space, including a one-word answer", () => {
    expect(wordBoundary("Oui.", false)).toBe(0);
    expect(wordBoundary("Oui.", true)).toBe(4);
    expect(wordBoundary("alpha beta", false)).toBe(6);
  });

  it("cuts only after a space and never before a joiner", () => {
    const joined = "hello \u200dworld more";
    expect(cutFrom(joined, 0, joined.length)).toBe(joined.indexOf("more"));
    expect(cutFrom("one two three", 0, 5)).toBe(4);
    expect(cutFrom("https://example.test/very/long/path", 0, 20)).toBe(0);
  });

  it("steps toward the goal and lands on it once the step covers it", () => {
    const text = "word ".repeat(40);
    const goal = wordBoundary(text, false);
    const first = nextPacedLength(0, text, goal, 16);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(goal);
    expect(text.slice(0, first).endsWith(" ")).toBe(true);
    expect(nextPacedLength(goal - 2, text, goal, 64)).toBe(goal);
  });
});

describe("steady chunks", () => {
  const frames: FrameRequestCallback[] = [];
  let now = 0;

  beforeEach(() => {
    frames.length = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal("document", { hidden: false, documentElement: { dataset: {} } });
    vi.stubGlobal("performance", { now: () => 0 });
    now = 0;
    resetLivePace();
  });

  afterEach(() => {
    resetLivePace();
    vi.unstubAllGlobals();
  });

  function flush(dt = 16) {
    now += dt;
    const pending = frames.splice(0);
    for (const cb of pending) cb(now);
  }

  it("shows a steady delta under the burst at once, including a partial word and Oui.", () => {
    expect(readPacedLiveText("t", "Voici ", false)).toBe("Voici ");
    expect(readPacedLiveText("t", "Voici le plan.", false)).toBe("Voici le plan.");
    expect(readPacedLiveText("t", "Oui.", false)).toBe("Oui.");
    expect("const y".length).toBeLessThan(PACE_BURST_CHARS);
    expect(readPacedLiveText("code", "const y", false)).toBe("const y");
    expect(readPacedLiveText("code", "const y = 2", false)).toBe("const y = 2");
    expect(frames).toHaveLength(0);
  });

  it("advances through a word longer than one step, then keeps pacing", () => {
    const token = "n".repeat(120);
    const text = `Read ${token} and then the rest of the note stays paced.`;
    expect(text.length).toBeGreaterThan(PACE_BURST_CHARS);
    const stop = subscribeLivePace("long", () => {});
    const first = readPacedLiveText("long", text, false);
    expect(first).toBe("Read ");
    flush(16);
    const next = readPacedLiveText("long", text, false);
    expect(next.startsWith(`Read ${token} `)).toBe(true);
    expect(next.length).toBeLessThan(text.length);
    stop();
  });

  it("reveals a burst on word boundaries, then one render per later delta", () => {
    const burst = Array.from({ length: 80 }, (_, index) => `word${index} `).join("");
    expect(burst.length).toBeGreaterThan(PACE_BURST_CHARS);
    const stop = subscribeLivePace("burst", () => {});
    const first = readPacedLiveText("burst", burst, false);
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(burst.length);
    expect(first.endsWith(" ")).toBe(true);
    let seen = first;
    let guard = 0;
    while (seen !== burst && guard < 40) {
      flush(16 + guard);
      seen = readPacedLiveText("burst", burst, false);
      guard += 1;
    }
    expect(seen).toBe(burst);
    expect(readPacedLiveText("burst", `${burst}Oui.`, false)).toBe(`${burst}Oui.`);
    stop();
  });

  it("shows the whole reply when motion is reduced, the page is hidden, or the reply is done", () => {
    const burst = "word ".repeat(80);
    document.documentElement.dataset.reducedMotion = "true";
    expect(readPacedLiveText("t", burst, false)).toBe(burst);
    document.documentElement.dataset.reducedMotion = "false";
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    expect(readPacedLiveText("hidden", burst, false)).toBe(burst);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    const stop = subscribeLivePace("done", () => {});
    const partial = readPacedLiveText("done", burst, false);
    expect(partial.length).toBeLessThan(burst.length);
    expect(readPacedLiveText("done", burst, true)).toBe(burst);
    expect(readPacedLiveText("done", "", true)).toBe("");
    stop();
  });

  it("drops the frame when nobody is watching and when a frame arrives late", () => {
    const burst = "word ".repeat(80);
    const first = readPacedLiveText("late", burst, false);
    expect(first.length).toBeLessThan(burst.length);
    flush(PACE_STALE_FRAME_MS + 5);
    expect(readPacedLiveText("late", burst, false)).toBe(burst);

    const unwatched = "word ".repeat(80);
    subscribeLivePace("gone", () => {})();
    const opened = readPacedLiveText("gone", unwatched, false);
    expect(opened.length).toBeLessThan(unwatched.length);
    flush(16);
    expect(readPacedLiveText("gone", unwatched, false)).toBe(unwatched);
  });
});

it("paces unspaced text without exposing partial ASCII runs", () => {
  const prefix = "漢字かな한글𠀀".repeat(4);
  const token = "abc-123_".repeat(18);
  const text = prefix + token + prefix;
  const first = nextPacedLength(0, text, text.length, 16);
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThanOrEqual(prefix.length);
  expect(nextPacedLength(prefix.length, text, text.length, 16)).toBe(prefix.length + token.length);
  expect(cutFrom("𠀀字", 0, 1)).toBe(0);
  expect(cutFrom("か\u3099字", 0, 1)).toBe(0);
});
