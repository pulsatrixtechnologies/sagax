import { describe, expect, it } from "vitest";

import {
  charVk,
  controlMessage,
  grantMessage,
  isForwardedKey,
  keyToVk,
  mouseButton,
  normalizedPoint,
  translateHostKey,
  wheelDelta,
} from "./remote-control-input";

describe("normalizedPoint", () => {
  const rect = { left: 100, top: 50, width: 1000, height: 500 };
  it("maps a point inside the frame to 0..10000", () => {
    expect(normalizedPoint(600, 300, rect)).toEqual({ x: 5000, y: 5000 });
    expect(normalizedPoint(100, 50, rect)).toEqual({ x: 0, y: 0 });
    expect(normalizedPoint(1100, 550, rect)).toEqual({ x: 10000, y: 10000 });
  });
  it("clamps points outside the frame to its edges", () => {
    expect(normalizedPoint(0, 0, rect)).toEqual({ x: 0, y: 0 });
    expect(normalizedPoint(5000, 5000, rect)).toEqual({ x: 10000, y: 10000 });
  });
});

describe("mouseButton", () => {
  it("remaps browser buttons to our left/right/middle order", () => {
    expect(mouseButton(0)).toBe(0);
    expect(mouseButton(2)).toBe(1);
    expect(mouseButton(1)).toBe(2);
    expect(mouseButton(4)).toBeNull();
  });
});

describe("wheelDelta", () => {
  it("turns pixel deltas into a small inverted line count", () => {
    expect(wheelDelta(100)).toBe(-1);
    expect(wheelDelta(-100)).toBe(1);
    expect(wheelDelta(0)).toBe(0);
    expect(wheelDelta(100000)).toBe(-50);
  });
});

describe("keyToVk / isForwardedKey / charVk", () => {
  it("maps named keys to Windows virtual-key codes and leaves Command for send time", () => {
    expect(keyToVk("Enter")).toBe(0x0d);
    expect(keyToVk("ArrowLeft")).toBe(0x25);
    expect(keyToVk("F5")).toBe(0x74);
    expect(keyToVk("KeyA")).toBeNull();
    // Command is not a virtual key. Windows and Linux receive Control at send time.
    expect(keyToVk("MetaLeft")).toBeNull();
    expect(keyToVk("MetaRight")).toBeNull();
  });
  it("forwards navigation/modifier keys and anything held with Ctrl/Alt/Meta", () => {
    expect(isForwardedKey("ArrowLeft", { ctrl: false, alt: false, meta: false })).toBe(true);
    expect(isForwardedKey("KeyA", { ctrl: false, alt: false, meta: false })).toBe(false);
    expect(isForwardedKey("KeyA", { ctrl: true, alt: false, meta: false })).toBe(true);
  });
  it("gives the VK of a letter or digit for a shortcut", () => {
    expect(charVk("a")).toBe(0x41);
    expect(charVk("Z")).toBe(0x5a);
    expect(charVk("5")).toBe(0x35);
    expect(charVk("é")).toBeNull();
  });
});

describe("translateHostKey", () => {
  const rest = { ctrl: false, alt: false, meta: false, shift: false, repeat: false, commandAsControlHeld: false };

  it("sends Command+A to Linux as one Control+A when Command itself was not seen", () => {
    const step = translateHostKey({ ...rest, action: "down", code: "KeyA", key: "a", meta: true, os: "linux" });
    expect(step.events).toEqual([
      { t: "k", k: 0x11, d: 1 },
      { t: "k", k: 0x41, d: 1 },
      { t: "k", k: 0x41, d: 0 },
      { t: "k", k: 0x11, d: 0 },
    ]);
    expect(step.swallowUp).toBe(true);
    expect(step.commandAsControlHeld).toBe(false);
    const again = translateHostKey({ ...rest, action: "down", code: "KeyA", key: "a", meta: true, os: "linux", repeat: true });
    expect(again.events).toEqual([]);
  });

  it("sends Command+C to Windows the same way", () => {
    const step = translateHostKey({ ...rest, action: "down", code: "KeyC", key: "c", meta: true, os: "windows" });
    expect(step.events).toEqual([
      { t: "k", k: 0x11, d: 1 },
      { t: "k", k: 0x43, d: 1 },
      { t: "k", k: 0x43, d: 0 },
      { t: "k", k: 0x11, d: 0 },
    ]);
  });

  it("keeps Control held for Command+A then Command+C, and lifts it with Command", () => {
    const down = translateHostKey({ ...rest, action: "down", code: "MetaLeft", key: "Meta", meta: true, os: "windows" });
    const a = translateHostKey({ ...rest, action: "down", code: "KeyA", key: "a", meta: true, os: "linux", commandAsControlHeld: down.commandAsControlHeld });
    const c = translateHostKey({ ...rest, action: "down", code: "KeyC", key: "c", meta: true, os: "windows", commandAsControlHeld: a.commandAsControlHeld });
    const up = translateHostKey({ ...rest, action: "up", code: "MetaLeft", key: "Meta", os: "linux", commandAsControlHeld: c.commandAsControlHeld });
    expect(down.events).toEqual([{ t: "k", k: 0x11, d: 1 }]);
    expect(a.events).toEqual([{ t: "k", k: 0x41, d: 1 }, { t: "k", k: 0x41, d: 0 }]);
    expect(c.events).toEqual([{ t: "k", k: 0x43, d: 1 }, { t: "k", k: 0x43, d: 0 }]);
    expect(up.events).toEqual([{ t: "k", k: 0x11, d: 0 }]);
    expect(up.commandAsControlHeld).toBe(false);
  });

  it("does not send Command as Control to a Mac", () => {
    const meta = translateHostKey({ ...rest, action: "down", code: "MetaLeft", key: "Meta", meta: true, os: "macos" });
    const copy = translateHostKey({ ...rest, action: "down", code: "KeyC", key: "c", meta: true, os: "macos" });
    expect(meta.events).toEqual([]);
    expect(copy.events).toEqual([]);
  });

  it("leaves a physical Ctrl+A and a typed letter unchanged", () => {
    const down = translateHostKey({ ...rest, action: "down", code: "KeyA", key: "a", ctrl: true, os: "linux" });
    const up = translateHostKey({ ...rest, action: "up", code: "KeyA", key: "a", ctrl: true, os: "linux" });
    const typed = translateHostKey({ ...rest, action: "down", code: "KeyB", key: "b", os: "windows" });
    expect(down.events).toEqual([{ t: "k", k: 0x41, d: 1 }]);
    expect(up.events).toEqual([{ t: "k", k: 0x41, d: 0 }]);
    expect(typed.events).toEqual([{ t: "x", s: "b" }]);
  });
});

describe("wire messages", () => {
  it("frames an event batch and a grant toggle", () => {
    expect(controlMessage([{ t: "m", x: 1, y: 2 }])).toBe("{\"t\":\"ev\",\"e\":[{\"t\":\"m\",\"x\":1,\"y\":2}]}");
    expect(grantMessage(true)).toBe("{\"t\":\"grant\",\"on\":true}");
  });
});
