// #7032: the notification volume. A saved preference written before the
// slider existed (the sound id alone) keeps today's volume; a stored value is
// clamped to 0..100; and the volume is the gain actually applied to the tones.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load() {
  return import("./notification-sound");
}

describe("the saved notification volume (#7032)", () => {
  it("reads a preference saved without a volume as the volume everyone heard until now", async () => {
    const { notificationVolume } = await load();
    expect(notificationVolume.get()).toBe(100);
    // the old format: the sound id alone, exactly what Settings wrote before
    localStorage.setItem("sagax.notificationSound.v1", "chime-a");
    expect(notificationVolume.get()).toBe(100);
    localStorage.setItem("sagax.notificationSound.v1", "tick:40");
    expect(notificationVolume.get()).toBe(40);
  });

  it("clamps and rounds a stored value to 0..100, and never writes a read", async () => {
    const { notificationVolume } = await load();
    for (const [stored, read] of [["tick:150", 100], ["tick:-20", 0], ["tick:33.7", 34], ["tick:abc", 100], ["tick:", 100]] as const) {
      localStorage.setItem("sagax.notificationSound.v1", stored);
      expect(notificationVolume.get(), stored).toBe(read);
    }
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { ...memoryStorage(), setItem, getItem: () => null });
    const fresh = await load();
    fresh.notificationVolume.get();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("writes the sound id and the volume together, keeping the stored sound", async () => {
    const { currentNotificationSound, notificationVolume, notificationSoundChoice, notificationSoundPlan } = await load();
    notificationSoundChoice.set("blip" as const);
    notificationVolume.set(60);
    expect(localStorage.getItem("sagax.notificationSound.v1")).toBe("blip:60");
    // the sound still reads as the stored id once the key carries a volume
    expect(currentNotificationSound()).toBe("blip");
    expect(notificationSoundPlan(true)).toEqual({ platformSound: false, tone: "blip" });
    expect(notificationVolume.get()).toBe(60);
    // a value out of range is clamped on the way in too
    notificationVolume.set(140);
    expect(localStorage.getItem("sagax.notificationSound.v1")).toBe("blip:100");
    // moving only the volume keeps the sound that was stored before, even
    // one the old reader could not parse
    localStorage.setItem("sagax.notificationSound.v1", "tick:40");
    notificationVolume.set(70);
    expect(localStorage.getItem("sagax.notificationSound.v1")).toBe("tick:70");
    expect(currentNotificationSound()).toBe("tick");
  });
});

describe("the volume reaching the tones (#7032)", () => {
  it("scales each tone's peak gain by the saved volume, and leaves it whole at 100", async () => {
    const { NOTIFICATION_TONES, playNotificationSound } = await load();
      const oscillator = () => ({ type: "", frequency: { value: 0 }, connect: (next: unknown) => next, start: () => {}, stop: () => {} });
    const gain = () => {
      const curve: number[] = [];
      return {
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: (value: number) => { curve.push(value); },
        },
        connect: (next: unknown) => next,
        curve,
      };
    };
    const created: Array<{ connect: (next: unknown) => unknown; curve: number[] }> = [];
    vi.stubGlobal("AudioContext", class {
      state = "running";
      currentTime = 0;
      destination = {};
      createOscillator() { return oscillator(); }
      createGain() { const node = gain(); created.push(node); return node; }
    });
    localStorage.setItem("sagax.notificationSound.v1", "blip:50");
    expect(playNotificationSound("blip")).toBe(true);
    const peaks = created.map((node) => node.curve[0]!);
    const halves = NOTIFICATION_TONES.blip.map(([, , , peak]) => peak * 0.5);
    expect(peaks).toHaveLength(2);
    for (let index = 0; index < peaks.length; index += 1) {
      expect(peaks[index]).toBeCloseTo(halves[index]!, 10);
    }

    created.length = 0;
    localStorage.setItem("sagax.notificationSound.v1", "blip");
    expect(playNotificationSound("blip")).toBe(true);
    const whole = NOTIFICATION_TONES.blip.map(([, , , peak]) => peak);
    expect(created.map((node) => node.curve[0]!)).toEqual(whole);
  });
});