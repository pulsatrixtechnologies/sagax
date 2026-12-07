// An upload-only call (no streaming partials) ends a phrase on one steady
// silence. A short pause inside the phrase must not make two turns: each
// turn is a whole answer from the bot, so "Hello, hello. This is a test."
// was answered three times.
import { describe, expect, it } from "vitest";

import { FRAME_MS, STEADY_ENDPOINT, TurnDetector } from "./turns";

const voiced = { probability: 0.95, level: 0.1 };
const quiet = { probability: 0.01, level: 0.001 };

/** Speech and silence in milliseconds, alternating from speech; returns how many turns ended. */
function turnsEnded(detector: TurnDetector, spans: number[], words?: string): number {
  let ended = 0;
  spans.forEach((span, index) => {
    for (let at = 0; at < span; at += FRAME_MS) {
      const event = detector.feed(index % 2 === 0 ? voiced : quiet);
      if (index % 2 === 1 && words) detector.hint(words);
      if (event?.type === "end") ended += 1;
    }
  });
  return ended;
}

describe("the steady endpoint of an upload-only call", () => {
  const phrase = [700, 320, 900, 1_200]; // speech, a short pause, speech, the real end

  it("the default call may end the phrase at the short pause when the words look finished", () => {
    const detector = new TurnDetector();
    detector.setPause("normal");
    expect(turnsEnded(detector, phrase, "Hello, hello.")).toBe(2);
  });

  it("a steady call keeps the phrase whole: one turn", () => {
    const detector = new TurnDetector();
    detector.setSteady();
    detector.setProsody(false);
    expect(turnsEnded(detector, phrase, "Hello, hello.")).toBe(1);
  });

  it("the steady silence is the half second a realtime call waits, and has no early end", () => {
    // [D-20261206-119]: 500 ms as the realtime call, about 850 ms before
    expect(STEADY_ENDPOINT.completeMs).toBe(0);
    const detector = new TurnDetector();
    detector.setSteady();
    detector.setProsody(false);
    expect(turnsEnded(detector, [700, 448])).toBe(0);
    expect(turnsEnded(detector, [0, 64])).toBe(1);
  });

  it("a person who chose Patient keeps the longer steady silence", () => {
    const detector = new TurnDetector();
    detector.setSteady("patient");
    detector.setProsody(false);
    expect(turnsEnded(detector, [700, 700])).toBe(0);
    expect(turnsEnded(detector, [0, 300])).toBe(1);
  });
});
