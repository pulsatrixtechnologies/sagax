// #7032: the tones played at their written peaks, with no shared volume.
// The default has to be under full, and every note of a sound has to pass
// through that one gain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NOTIFICATION_VOLUME_DEFAULT,
  notificationSoundChoice,
  notificationSoundLevel,
  notificationSoundPlan,
  notificationSoundVolume,
  playNotificationSound,
} from "./notification-sound";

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

type Gain = {
  gain: { value: number; setValueAtTime: () => void; exponentialRampToValueAtTime: (value: number) => void };
  destination: unknown;
  connect: (target: unknown) => unknown;
  ramps: number[];
};

function installAudio() {
  const created: Gain[] = [];
  class Fake {
    state = "running";
    currentTime = 0;
    destination = { kind: "speakers" };
    resume() { return Promise.resolve(); }
    createOscillator() {
      const oscillator = {
        type: "sine",
        frequency: { value: 0 },
        connect(target: unknown) { return target; },
        start() {},
        stop() {},
      };
      return oscillator;
    }
    createGain() {
      const gain: Gain = {
        gain: {
          value: 1,
          setValueAtTime() {},
          exponentialRampToValueAtTime(value: number) { gain.ramps.push(value); },
        },
        destination: undefined,
        connect(target: unknown) { gain.destination = target; return target; },
        ramps: [],
      };
      created.push(gain);
      return gain;
    }
  }
  vi.stubGlobal("AudioContext", Fake);
  return created;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("window", { ogb: {} });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("notification sound volume", () => {
  it("defaults under full, which is today's loudness", () => {
    expect(Number(NOTIFICATION_VOLUME_DEFAULT)).toBeLessThan(100);
    expect(notificationSoundVolume.get()).toBe(NOTIFICATION_VOLUME_DEFAULT);
    expect(notificationSoundLevel()).toBe(0.4);
  });

  it("ignores a level outside 0 to 100 and keeps the quieter default", () => {
    notificationSoundVolume.set("200");
    expect(notificationSoundLevel()).toBe(0.4);
    localStorage.setItem("sagax.notificationSoundVolume.v1", "loud");
    expect(notificationSoundVolume.get()).toBe("40");
  });

  it("plays nothing for the system sound, and silence at 0 is not a failure", () => {
    expect(playNotificationSound("system")).toBe(false);
    notificationSoundVolume.set("0");
    expect(playNotificationSound("tick")).toBe(true);
    expect(globalThis.AudioContext).toBeUndefined();
  });

  it("sends every note of a sound through one gain at the person's level", async () => {
    vi.resetModules();
    const created = installAudio();
    const sound = await import("./notification-sound");
    sound.notificationSoundVolume.set("40");
    expect(sound.playNotificationSound("double-tick")).toBe(true);
    const master = created[0]!;
    expect(master.gain.value).toBe(0.4);
    expect(master.destination).toEqual({ kind: "speakers" });
    // The written peaks stay. The volume is the one stage in front of them.
    expect(created.slice(1).map((gain) => gain.ramps[0])).toEqual([0.25, 0.25]);
    expect(created.slice(1).every((gain) => gain.destination === master)).toBe(true);
    const before = created.length;
    sound.notificationSoundVolume.set("100");
    expect(sound.playNotificationSound("tick")).toBe(true);
    expect(created[before]!.gain.value).toBe(1);
  });

  // A custom tone at 0 used to stay in the plan. Before audio unlock, the
  // browser notification then omitted silent and played the system alert.
  it("returns a silent plan at volume 0, and both notifications are constructed silent", async () => {
    notificationSoundChoice.set("tick");
    notificationSoundVolume.set("0");
    try {
      expect(notificationSoundPlan(true)).toEqual({ platformSound: false, tone: null });
      expect(notificationSoundPlan(true, "system")).toEqual({ platformSound: true, tone: null });
      const notices: Array<NotificationOptions | undefined> = [];
      class FakeNotification {
        static permission: NotificationPermission = "granted";
        onclick: (() => void) | null = null;
        constructor(_title: string, options?: NotificationOptions) { notices.push(options); }
      }
      vi.stubGlobal("Notification", FakeNotification);
      const { presentNotification } = await import("./notify");
      const { receiveOrgApprovalsFrame } = await import("./org-approvals");
      expect(presentNotification({
        title: "Done",
        body: "All done",
        attention: { sound: true, persistent: false, bounce: null, flash: false },
        open: () => {},
      })).toBe(true);
      expect(notices[0]).toMatchObject({ silent: true });
      receiveOrgApprovalsFrame({ kind: "org.approvals", count: 1, added: [{ requestId: "r1", botName: "Helper" }] }, () => {});
      expect(notices[1]).toMatchObject({ silent: true });
      expect(notices.every((options) => options?.silent === true)).toBe(true);
    } finally {
      notificationSoundChoice.set("system");
      notificationSoundVolume.set(NOTIFICATION_VOLUME_DEFAULT);
    }
  });
});
