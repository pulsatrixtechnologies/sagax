import { describe, expect, it } from "vitest";
import { VOICE_CACHE_PRIME_MARKER, cachePrimePrompt, joinCachePrime, voiceOpenerFrameAllowed } from "./voice-first-sentence.ts";

describe("joinCachePrime", () => {
  it("returns none without a prime and joined when the prime is already done", async () => {
    expect(await joinCachePrime(undefined, () => {})).toBe("none");
    expect(await joinCachePrime(Promise.resolve(), () => {}, 50)).toBe("joined");
  });

  it("cancels a prime that is still running", async () => {
    let cancelled = false;
    const outcome = await joinCachePrime(new Promise(() => {}), () => { cancelled = true; }, 15);
    expect(outcome).toBe("cancelled");
    expect(cancelled).toBe(true);
  });
});

describe("cache prime prompt and opener audience", () => {
  it("keeps the system bytes as the prefix", () => {
    const prompt = cachePrimePrompt("You are Sage.");
    expect(prompt.startsWith("You are Sage.\n\n")).toBe(true);
    expect(prompt).toContain(VOICE_CACHE_PRIME_MARKER);
  });

  it("reaches only the person the turn speaks for", () => {
    const frame = { kind: "voice.opener", audience: "Ada" };
    expect(voiceOpenerFrameAllowed(frame, "ada", "operator")).toBe(true);
    expect(voiceOpenerFrameAllowed(frame, undefined, "ada")).toBe(true);
    expect(voiceOpenerFrameAllowed(frame, "bob", "operator")).toBe(false);
    expect(voiceOpenerFrameAllowed({ kind: "message" }, "bob", "operator")).toBe(true);
    const ended = { kind: "voice.call.ended", audience: "Ada" };
    expect(voiceOpenerFrameAllowed(ended, "ada", "operator")).toBe(true);
    expect(voiceOpenerFrameAllowed(ended, "bob", "operator")).toBe(false);
    expect(voiceOpenerFrameAllowed({ kind: "voice.call.ended" }, "ada", "operator")).toBe(false);
    // #4100: a listening session's frame reaches the person who listens only
    const listening = { kind: "listening", audience: "ada", sessionId: "ls_00000000000000000000" };
    expect(voiceOpenerFrameAllowed(listening, "ada", "operator")).toBe(true);
    expect(voiceOpenerFrameAllowed(listening, undefined, "ada")).toBe(true);
    expect(voiceOpenerFrameAllowed(listening, "bob", "operator")).toBe(false);
    expect(voiceOpenerFrameAllowed(listening, undefined, "operator")).toBe(false);
    expect(voiceOpenerFrameAllowed({ kind: "listening" }, "ada", "operator")).toBe(false);
  });
});
