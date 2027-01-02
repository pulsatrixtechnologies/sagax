// @vitest-environment happy-dom
// The desktop mascot's eyes (#11701): they follow a moving pointer every
// 50 ms, and a mascot at rest asks where the pointer is no more than before.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAZE_MS, GAZE_REACH, GAZE_REST_MS, GAZE_SETTLE_MS, gazeDelay } from "./gaze";
import type { FloatingPilot, Sensed } from "./pilot";
import { mascotFields, type FloatingSnapshot } from "./protocol";
import { useMascotLife, type MascotLife } from "./use-mascot-life";

describe("gazeDelay", () => {
  it("is quick only while the pointer moves near the mascot", () => {
    expect(gazeDelay({ now: 1000, movedAt: 990, distance: 100 })).toBe(GAZE_MS);
    expect(gazeDelay({ now: 1000, movedAt: 1000 - GAZE_SETTLE_MS, distance: 100 })).toBe(GAZE_REST_MS);
    expect(gazeDelay({ now: 1000, movedAt: 1000, distance: GAZE_REACH + 1 })).toBe(GAZE_REST_MS);
    expect(gazeDelay({ now: 1000, movedAt: 1000, distance: null })).toBe(GAZE_REST_MS);
  });
});

describe("the desktop mascot's gaze", () => {
  const snapshot = { v: 1, id: "bot_a", name: "Orion", label: "Orion", color: "green", skin: "none", avatar: null, pose: "idle", reduced: false, retro: false, sparkle: 0, locale: "en", menu: [], balloon: null, ...mascotFields({}) } as FloatingSnapshot;
  const window_ = { x: 500, y: 500 };
  let pointer: { x: number; y: number };
  let root: Root;
  let life: MascotLife;
  const sense = vi.fn(async () => ({
    cursor: { x: pointer.x - window_.x, y: pointer.y - window_.y }, room: { left: 400, right: 400 },
    geometry: { bounds: { x: 0, y: 0, width: 352, height: 716 }, workArea: { x: 0, y: 0, width: 1920, height: 1200 }, cursor: { ...pointer } },
  }));
  const pilot = { sense, halt: () => undefined } as unknown as FloatingPilot;
  const drag = { current: null };
  const Probe = () => {
    life = useMascotLife({ snapshot, pilot, drag });
    return null;
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  /** How often it asked over a second, the pointer moved by `step` before each 10 ms. */
  const asked = async (step: number) => {
    sense.mockClear();
    for (let at = 0; at < 1000; at += 10) {
      pointer = { x: pointer.x + step, y: pointer.y };
      await wait(10);
    }
    return sense.mock.calls.length;
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    pointer = { x: 560, y: 480 };
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks five times a second while the pointer is still or far, as it always did", async () => {
    await wait(GAZE_SETTLE_MS * 3);
    expect(await asked(0)).toBeLessThanOrEqual(1000 / GAZE_REST_MS);
    pointer = { x: window_.x + GAZE_REACH * 2, y: 480 };
    await wait(GAZE_SETTLE_MS * 3);
    expect(await asked(1)).toBeLessThanOrEqual(1000 / GAZE_REST_MS);
  });

  it("follows a moving pointer every 50 ms, and slows down again once it stops", async () => {
    await wait(GAZE_REST_MS * 2);
    expect(await asked(1)).toBeGreaterThanOrEqual(16);
    await wait(GAZE_SETTLE_MS + GAZE_REST_MS);
    expect(await asked(0)).toBeLessThanOrEqual(1000 / GAZE_REST_MS);
  });

  it("turns the eyes at the next quick reading", async () => {
    await asked(1);
    const before = life.mascot.frame(performance.now()).pupilX;
    pointer = { x: pointer.x + 120, y: pointer.y };
    await wait(GAZE_MS + 5);
    expect(life.mascot.frame(performance.now()).pupilX).toBeGreaterThan(before + 0.2);
  });

  it("a mascot walking past a still pointer is no move of the pointer", async () => {
    await wait(GAZE_SETTLE_MS * 3);
    sense.mockClear();
    for (let at = 0; at < 1000; at += 50) {
      window_.x += 2;
      await wait(50);
    }
    expect(sense.mock.calls.length).toBeLessThanOrEqual(1000 / GAZE_REST_MS);
  });

  it("wakes at once for a move the window hears itself", async () => {
    await wait(GAZE_SETTLE_MS * 3);
    sense.mockClear();
    await act(async () => { window.dispatchEvent(new PointerEvent("pointermove")); });
    await wait(1);
    expect(sense).toHaveBeenCalledTimes(1);
  });
});

describe("the gaze where main tells it (#11701)", () => {
  const snapshot = { v: 1, id: "bot_a", name: "Orion", label: "Orion", color: "green", skin: "none", avatar: null, pose: "idle", reduced: false, retro: false, sparkle: 0, locale: "en", menu: [], balloon: null, ...mascotFields({}) } as FloatingSnapshot;
  const sense = vi.fn();
  const stop = vi.fn();
  let tell: ((sensed: Sensed) => void) | null = null;
  const watch = vi.fn((listener: (sensed: Sensed) => void) => {
    tell = listener;
    return () => { tell = null; stop(); };
  });
  const pilot = { sense, watch, halt: () => undefined, wander: async () => undefined } as unknown as FloatingPilot;
  const drag = { current: null };
  let root: Root;
  let life: MascotLife;
  const Probe = () => {
    life = useMascotLife({ snapshot, pilot, drag });
    return null;
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const hide = (on: boolean) => act(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => on });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const pupil = () => life.mascot.frame(performance.now()).pupilX;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    for (const mock of [sense, stop, watch]) mock.mockClear();
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
  });
  afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(document, "hidden");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks nothing, at rest or not, and turns the eyes as it is told", async () => {
    await act(async () => tell!({ cursor: { x: -200, y: 0 }, room: { left: 400, right: 400 } }));
    const left = pupil();
    await act(async () => tell!({ cursor: { x: 200, y: 0 }, room: { left: 400, right: 400 } }));
    expect(pupil()).toBeGreaterThan(left + 0.2);
    await wait(3000);
    expect(sense).not.toHaveBeenCalled();
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("still greets a pointer that came and stays, though it is told of it once", async () => {
    await act(async () => tell!({ cursor: { x: 60, y: 20 }, room: null }));
    const seen = new Set<string>();
    for (let at = 0; at < 2600; at += 100) {
      await wait(100);
      seen.add(life.activity);
    }
    expect(seen).toContain("wave");
  });

  it("stops being told while it is hidden or asleep, and starts again after", async () => {
    await hide(true);
    expect(stop).toHaveBeenCalledTimes(1);
    await hide(false);
    expect(watch).toHaveBeenCalledTimes(2);
    for (let at = 0; at < 3_600_000 && life.activity !== "sleep"; at += 5000) await wait(5000);
    expect(life.activity).toBe("sleep");
    expect(tell).toBeNull();
    await act(async () => life.dispatch({ type: "pet", now: performance.now() }));
    expect(tell).not.toBeNull();
  });

  it("follows at once a move the window hears itself", async () => {
    await act(async () => tell!({ cursor: { x: -200, y: 0 }, room: null }));
    const before = pupil();
    await wait(GAZE_MS);
    await act(async () => { window.dispatchEvent(new PointerEvent("pointermove", { clientX: window.innerWidth, clientY: window.innerHeight * 0.6 })); });
    expect(pupil()).toBeGreaterThan(before + 0.2);
  });
});
