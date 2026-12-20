// The rules of shared/device-power.ts, on their own (#6556 lot 2): asleep is
// not offline, a wake attempt writes an audit line, a held request replays
// when the computer is back, and Never allow gets neither (#8596).
import { describe, expect, it } from "vitest";

import {
  DEVICE_ASPLEEP_WINDOW_MS,
  createPendingQueue,
  decideWake,
  devicePowerState,
  type WakeAuditLine,
} from "./device-power.ts";

const NOW = 1_700_000_000_000;
const seen = (agoMs: number) => ({ lastSeenAt: NOW - agoMs, now: NOW });

const state = (over: Record<string, unknown> = {}) =>
  devicePowerState({ connected: false, powerHint: undefined, ...over } as never);

describe("devicePowerState", () => {
  it("a connected computer is awake", () => {
    expect(state({ connected: true, lastSeenAt: null })).toBe("awake");
  });

  it("a computer that slept recently is asleep, not offline", () => {
    expect(state({ ...seen(60_000), powerHint: "sleep" })).toBe("asleep");
  });

  it("asleep stays distinct from offline: no sleep hint is offline", () => {
    expect(state({ ...seen(60_000) })).toBe("offline");
  });

  it("a machine that shut down is offline even with a recent contact", () => {
    expect(state({ ...seen(60_000), powerHint: "down" })).toBe("offline");
  });

  it("a sleep older than the window is offline", () => {
    expect(state({ ...seen(DEVICE_ASPLEEP_WINDOW_MS + 1), powerHint: "sleep" })).toBe("offline");
  });

  it("a computer that never connected is offline", () => {
    expect(state({ lastSeenAt: null, powerHint: "sleep" })).toBe("offline");
  });
});

const collect = () => {
  const lines: WakeAuditLine[] = [];
  return { lines, audit: (line: WakeAuditLine) => lines.push(line) };
};

const asleep = { connected: false, ...seen(60_000), powerHint: "sleep" as const };
const offline = { connected: false, ...seen(60_000) };
const awake = { connected: true, lastSeenAt: NOW, powerHint: undefined, now: NOW };

describe("decideWake", () => {
  it("an awake computer sends the request now, with no audit line", () => {
    const { lines, audit } = collect();
    const decision = decideWake(awake, { computerId: "pc-1", neverAllow: false }, audit);
    expect(decision).toEqual({ action: "send", state: "awake", holdsRequest: false });
    expect(lines).toEqual([]);
  });

  it("an asleep computer is offered a wake and writes the audit line", () => {
    const { lines, audit } = collect();
    const decision = decideWake(asleep, { computerId: "pc-1", neverAllow: false }, audit);
    expect(decision).toEqual({ action: "wake", state: "asleep", holdsRequest: true });
    expect(lines).toEqual([{ at: NOW, computerId: "pc-1", state: "asleep", action: "wake", reason: null }]);
  });

  it("an offline computer holds the request and records why, with no wake", () => {
    const { lines, audit } = collect();
    const decision = decideWake(offline, { computerId: "pc-1", neverAllow: false }, audit);
    expect(decision).toEqual({ action: "hold", state: "offline", holdsRequest: true });
    expect(lines[0]).toMatchObject({ state: "offline", action: "hold" });
  });

  it("Never allow gets no wake, no hold and the refusal is audited", () => {
    const { lines, audit } = collect();
    const decision = decideWake(asleep, { computerId: "pc-1", neverAllow: true }, audit);
    expect(decision).toEqual({ action: "refuse", state: "asleep", reason: "never_allow", holdsRequest: false });
    expect(lines).toEqual([{ at: NOW, computerId: "pc-1", state: "asleep", action: "refuse", reason: "never_allow" }]);
  });
});

describe("pending replay", () => {
  it("a held request goes out when the computer comes back", () => {
    const queue = createPendingQueue();
    const { audit } = collect();
    const away = decideWake(asleep, { computerId: "pc-1", neverAllow: false }, audit);
    expect(away.holdsRequest).toBe(true);
    queue.queue("pc-1", { send: "hello" }, NOW);
    queue.queue("pc-1", { send: "again" }, NOW + 1);
    expect(queue.size("pc-1")).toBe(2);

    const back = decideWake(awake, { computerId: "pc-1", neverAllow: false }, audit);
    expect(back.action).toBe("send");
    const replayed = queue.drain("pc-1");
    expect(replayed.map((held) => held.payload)).toEqual([{ send: "hello" }, { send: "again" }]);
    expect(queue.size("pc-1")).toBe(0);
    expect(queue.drain("pc-1")).toEqual([]);
  });

  it("a computer set to Never allow never holds a request", () => {
    const queue = createPendingQueue();
    const { audit } = collect();
    const decision = decideWake(offline, { computerId: "pc-1", neverAllow: true }, audit);
    expect(decision.holdsRequest).toBe(false);
    expect(queue.size("pc-2")).toBe(0);
  });
});