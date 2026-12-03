import { describe, expect, it } from "vitest";

import { createCaptureTurnFor } from "./captureTurnFor.ts";

// A capture that runs late (a quiet spell, a restart days later) must anchor a
// relative day to the day the turn was said, so the turn carries its own time.
function host(path: unknown[]) {
  return {
    store: { activePath: () => path },
    extractTurnImages: (text: string) => ({ text }),
  };
}

describe("captureTurnFor", () => {
  const saidAt = Date.parse("2026-09-24T23:50:00");
  const path = [
    { role: "user", kind: "text", text: "I leave tomorrow", at: saidAt },
    { role: "bot", kind: "text", text: "Noted.", at: saidAt + 9_000, turnId: "turn-1" },
  ];

  it("carries the moment of the turn, from the transcript row", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(path));
    expect(captureTurnFor("thread-1", "turn-1")).toMatchObject({ at: saidAt + 9_000, turnId: "turn-1" });
  });

  it("still reads nothing for a turn whose reply is off the active path", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(path.slice(0, 1)));
    expect(captureTurnFor("thread-1", "turn-1")).toBeNull();
  });
});
