// The earned fanfare (unlock-fanfare.ts): the mock-up's notes on a fake
// context, and silence when the person's switch, this computer's mute or
// the audio gate says so.
import { describe, expect, it, vi } from "vitest";
import { playUnlockFanfare, scheduleUnlockFanfare, unlockFanfareAllowed } from "./unlock-fanfare";

interface Recorded {
  kind: "osc" | "noise";
  type: string;
  frequency: number;
  detune: number;
  start: number;
}

function param(initial = 0) {
  const value = { current: initial };
  return {
    get value() { return value.current; },
    set value(next: number) { value.current = next; },
    setValueAtTime(next: number) { value.current = next; },
    // Ramps are in the future. They must not replace the value already set for the start time.
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
}

function fakeContext() {
  const recorded: Recorded[] = [];
  const node = () => {
    const self = {
      type: "",
      frequency: param(),
      detune: param(),
      gain: param(),
      delayTime: param(),
      Q: param(),
      threshold: param(),
      ratio: param(),
      buffer: null as { getChannelData: () => Float32Array } | null,
      connect() { return self; },
      start(at = 0) {
        recorded.push({
          kind: self.buffer ? "noise" : "osc",
          type: self.type,
          frequency: self.frequency.value,
          detune: self.detune.value,
          start: at,
        });
      },
      stop() {},
    };
    return self;
  };
  const context = {
    currentTime: 0,
    sampleRate: 8_000,
    destination: {},
    createDynamicsCompressor: () => node(),
    createGain: () => node(),
    createDelay: () => node(),
    createBiquadFilter: () => node(),
    createOscillator: () => node(),
    createBufferSource: () => node(),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  return { context: context as unknown as BaseAudioContext, recorded };
}

const open = { personSound: true as boolean | undefined, computerSound: true, audioAllowed: true };

describe("unlock fanfare gate", () => {
  it("plays when the person has not turned it off, this computer is unmuted and audio is allowed", () => {
    expect(unlockFanfareAllowed(open)).toBe(true);
    expect(unlockFanfareAllowed({ ...open, personSound: undefined })).toBe(true);
  });

  it("stays silent for the person's switch, this computer's mute or the audio gate", () => {
    expect(unlockFanfareAllowed({ ...open, personSound: false })).toBe(false);
    expect(unlockFanfareAllowed({ ...open, computerSound: false })).toBe(false);
    expect(unlockFanfareAllowed({ ...open, audioAllowed: false })).toBe(false);
    const openContext = vi.fn(() => { throw new Error("opened"); });
    expect(playUnlockFanfare({ ...open, personSound: false, openContext })).toBe(false);
    expect(playUnlockFanfare({ ...open, computerSound: false, openContext })).toBe(false);
    expect(playUnlockFanfare({ ...open, audioAllowed: false, openContext })).toBe(false);
    expect(openContext).not.toHaveBeenCalled();
  });
});

describe("unlock fanfare notes", () => {
  it("schedules the rising brass, the chord, the drum, the cymbal and the bells", () => {
    const { context, recorded } = fakeContext();
    expect(playUnlockFanfare({ ...open, context, random: () => 0.5 })).toBe(true);
    const notes = recorded.filter((item) => item.kind === "osc" && item.detune === 0);
    const at = (frequency: number, start: number) => notes.some((item) => item.frequency === frequency && Math.abs(item.start - start) < 1e-9);
    // t0 is currentTime + 0.03. The three rising notes, then the hit at 0.44.
    expect(at(196, 0.03)).toBe(true);
    expect(at(261.63, 0.17)).toBe(true);
    expect(at(329.63, 0.31)).toBe(true);
    for (const frequency of [130.81, 196, 261.63, 329.63, 392, 523.25]) expect(at(frequency, 0.47)).toBe(true);
    expect(at(659.25, 0.69)).toBe(true);
    expect(at(783.99, 0.91)).toBe(true);
    // the drum starts an octave-ish above its pitch, then falls
    expect(at(55 * 2.2, 0.47)).toBe(true);
    expect(at(82.4 * 2.2, 0.47)).toBe(true);
    expect(at(1046.5, 0.52)).toBe(true);
    expect(at(1568, 0.59)).toBe(true);
    expect(at(2093, 0.66)).toBe(true);
    expect(at(2637, 0.73)).toBe(true);
    const brass = recorded.filter((item) => item.type === "sawtooth");
    expect(brass.filter((item) => item.detune === -9)).toHaveLength(11);
    expect(brass.filter((item) => item.detune === 8)).toHaveLength(11);
    expect(recorded.filter((item) => item.kind === "noise").map((item) => item.start)).toEqual([0.03, 0.47]);
  });

  it("can be scheduled on a context the caller keeps", () => {
    const { context, recorded } = fakeContext();
    scheduleUnlockFanfare(context, () => 0);
    expect(recorded.length).toBeGreaterThan(0);
  });
});
