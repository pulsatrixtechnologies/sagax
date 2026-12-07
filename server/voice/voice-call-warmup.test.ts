import { afterEach, describe, expect, it, vi } from "vitest";

import { VOICE_TURN_WARM_JOIN_MS, VoiceCallWarmup } from "./voice-call-warmup.ts";

describe("VoiceCallWarmup", () => {
  it("starts a warm when the call starts", async () => {
    const warm = new VoiceCallWarmup();
    let ran = 0;
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    await warm.join("t1");
    expect(ran).toBe(1);
  });

  it("does not start a second warm for the same call", async () => {
    const warm = new VoiceCallWarmup();
    let ran = 0;
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    await warm.join("t1");
    // a keepalive after the warm has finished
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    await warm.join("t1");
    expect(ran).toBe(1);
  });

  it("joins immediately when the thread has no warm", async () => {
    const warm = new VoiceCallWarmup();
    await expect(warm.join("missing")).resolves.toBeUndefined();
  });

  it("waits for the warm before join resolves", async () => {
    const warm = new VoiceCallWarmup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let finished = false;
    warm.begin("t1", "call-0123456789", async () => { await gate; });
    const pending = warm.join("t1").then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    release();
    await pending;
    expect(finished).toBe(true);
  });

  it("cancels the warm and still lets join wait until the run finishes", async () => {
    const warm = new VoiceCallWarmup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let signal!: AbortSignal;
    warm.begin("t1", "call-0123456789", async (next) => {
      signal = next;
      await gate;
    });
    await Promise.resolve();
    expect(warm.cancel("t1", "call-other-123")).toBe(false);
    expect(signal.aborted).toBe(false);
    expect(warm.cancel("t1", "call-0123456789")).toBe(true);
    expect(signal.aborted).toBe(true);
    let finished = false;
    const pending = warm.join("t1").then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    release();
    await pending;
    expect(finished).toBe(true);
  });

  it("warms again after that call has ended", async () => {
    const warm = new VoiceCallWarmup();
    let ran = 0;
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    await warm.join("t1");
    expect(warm.cancel("t1", "call-0123456789")).toBe(true);
    warm.begin("t1", "call-0123456789", async () => { ran += 1; });
    await warm.join("t1");
    expect(ran).toBe(2);
  });

  // A new call on the thread keeps the process the previous call's warm
  // holds (VoiceTurnSessions.plan, server/voice/voice-turn.ts). An aborted
  // warm signal is a hangup to the engine, which closes that process, so
  // the replacement must not abort it (server/voice-call-latency.e2e.test.ts).
  it("replaces a call only after the previous warm finishes, without aborting it", async () => {
    const warm = new VoiceCallWarmup();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstSignal!: AbortSignal;
    let secondStarted = false;
    warm.begin("t1", "call-aaaaaaaa", async (signal) => {
      firstSignal = signal;
      await firstGate;
    });
    await Promise.resolve();
    expect(firstSignal.aborted).toBe(false);
    warm.begin("t1", "call-bbbbbbbb", async () => { secondStarted = true; });
    await Promise.resolve();
    expect(firstSignal.aborted).toBe(false);
    expect(secondStarted).toBe(false);
    // The replacement is the job join waits on, and cancel still finds it.
    expect(warm.cancel("t1", "call-bbbbbbbb")).toBe(true);
    releaseFirst();
    await warm.join("t1");
    expect(secondStarted).toBe(false);
  });

  // M-20261207-025 / D-20261206-112: a call turn starts at once. It waits
  // for the call's warm at most a short cap, and never stops it: the warm's
  // process is what the turn takes over when it is up.
  describe("joinWithin", () => {
    afterEach(() => { vi.useRealTimers(); });

    it("does not wait when the thread has no warm", async () => {
      const warm = new VoiceCallWarmup();
      await expect(warm.joinWithin("missing", VOICE_TURN_WARM_JOIN_MS)).resolves.toEqual({ waitedMs: 0, outcome: "none" });
    });

    it("says done when the warm finishes within the cap", async () => {
      vi.useFakeTimers();
      const warm = new VoiceCallWarmup();
      warm.begin("t1", "call-0123456789", () => new Promise<void>((resolve) => { setTimeout(resolve, 400); }));
      const joined = warm.joinWithin("t1", VOICE_TURN_WARM_JOIN_MS);
      await vi.advanceTimersByTimeAsync(400);
      await expect(joined).resolves.toEqual({ waitedMs: 400, outcome: "done" });
    });

    it("goes on at the cap and leaves the warm running, neither aborted nor forgotten", async () => {
      vi.useFakeTimers();
      const warm = new VoiceCallWarmup();
      let signal!: AbortSignal;
      let finished = false;
      // a Claude warm that waited for an init the real CLI never prints
      warm.begin("t1", "call-0123456789", (next) => {
        signal = next;
        return new Promise<void>((resolve) => { setTimeout(() => { finished = true; resolve(); }, 120_000); });
      });
      const joined = warm.joinWithin("t1", VOICE_TURN_WARM_JOIN_MS);
      await vi.advanceTimersByTimeAsync(VOICE_TURN_WARM_JOIN_MS);
      await expect(joined).resolves.toEqual({ waitedMs: VOICE_TURN_WARM_JOIN_MS, outcome: "cap" });
      expect(signal.aborted).toBe(false);
      expect(finished).toBe(false);
      // a later turn of the call waits the cap again, never the whole warm
      const again = warm.joinWithin("t1", VOICE_TURN_WARM_JOIN_MS);
      await vi.advanceTimersByTimeAsync(VOICE_TURN_WARM_JOIN_MS);
      await expect(again).resolves.toMatchObject({ outcome: "cap" });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(finished).toBe(true);
      await expect(warm.joinWithin("t1", VOICE_TURN_WARM_JOIN_MS)).resolves.toEqual({ waitedMs: 0, outcome: "none" });
    });
  });

  it("runs the replacement when the new call is not cancelled", async () => {
    const warm = new VoiceCallWarmup();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let secondStarted = false;
    warm.begin("t1", "call-aaaaaaaa", async () => { await firstGate; });
    await Promise.resolve();
    warm.begin("t1", "call-bbbbbbbb", async () => { secondStarted = true; });
    await Promise.resolve();
    expect(secondStarted).toBe(false);
    releaseFirst();
    await warm.join("t1");
    expect(secondStarted).toBe(true);
  });
});
