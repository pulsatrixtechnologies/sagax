import { describe, expect, it } from "vitest";

import { expandPersonOrder, nextOrderPlace, resolveComputerOrder, type ComputerOrderDevice } from "./computer-order.ts";

const laptop: ComputerOrderDevice = { key: "laptop", online: true, access: "always", lastSeenAt: 1 };
const tower: ComputerOrderDevice = { key: "tower", online: true, access: "always", lastSeenAt: 2 };
const order = ["computer:laptop", "computer:tower", "cloud"];

describe("the person's computer order (D-20261207-056)", () => {
  it("gives Tower when Laptop is off", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      devices: [{ ...laptop, online: false }, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.first).toMatchObject({ place: "this_computer", key: "tower", usable: true });
    expect(resolved.candidates.find((candidate) => candidate.key === "laptop")).toMatchObject({ usable: false, reason: "offline" });
  });

  it("gives the cloud when Laptop and Tower are both off", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      devices: [{ ...laptop, online: false }, { ...tower, online: false }],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(resolved.first).toMatchObject({ place: "cloud", usable: true });
  });

  it("skips Ask each time for a routine and uses the next computer", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      devices: [{ ...laptop, access: "ask" }, tower],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(resolved.candidates.find((candidate) => candidate.key === "laptop")).toMatchObject({ usable: false, reason: "ask" });
    expect(resolved.first).toMatchObject({ key: "tower" });
    const asked = resolveComputerOrder({
      personOrder: order,
      devices: [{ ...laptop, access: "ask" }, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(asked.first).toMatchObject({ key: "laptop", usable: true });
  });

  it("skips Never allow", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      devices: [{ ...laptop, access: "never" }, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.candidates.find((candidate) => candidate.key === "laptop")).toMatchObject({ reason: "never" });
    expect(resolved.first).toMatchObject({ key: "tower" });
  });

  it("starts on the cloud when the person put it first", () => {
    const resolved = resolveComputerOrder({
      personOrder: ["cloud", "computer:laptop"],
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.first).toMatchObject({ place: "cloud" });
    expect(resolved.tokens).toEqual(["cloud", "computer:laptop"]);
  });

  it("ignores an unknown key", () => {
    const resolved = resolveComputerOrder({
      personOrder: ["computer:ghost", "computer:tower", "cloud"],
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.tokens).not.toContain("computer:ghost");
    expect(resolved.first).toMatchObject({ key: "tower" });
  });

  it("puts a computer that is not listed yet after the last listed computer", () => {
    expect(expandPersonOrder(["computer:laptop", "cloud"], [laptop, tower])).toEqual(["computer:laptop", "computer:tower", "cloud"]);
  });

  it("puts a new computer before cloud when the saved list names no computer", () => {
    expect(expandPersonOrder(["cloud"], [tower])).toEqual(["computer:tower", "cloud"]);
  });

  it("moves once to the next usable place after a computer was not taken", () => {
    const next = nextOrderPlace({
      personOrder: order, devices: [laptop, tower], kind: "asked", sandboxConfigured: true, failedKey: "laptop", alreadyMoved: false,
    });
    expect(next).toMatchObject({ place: "this_computer", key: "tower", usable: true });
    expect(nextOrderPlace({
      personOrder: order, devices: [laptop, tower], kind: "asked", sandboxConfigured: true, failedKey: "laptop", alreadyMoved: true,
    })).toBeNull();
    expect(nextOrderPlace({
      personOrder: null, devices: [laptop, tower], kind: "asked", sandboxConfigured: true, failedKey: "laptop", alreadyMoved: false,
    })).toBeNull();
  });

  it("skips Ask on an unasked move and lands on the cloud", () => {
    const next = nextOrderPlace({
      personOrder: order,
      devices: [laptop, { ...tower, access: "ask" }],
      kind: "unasked",
      sandboxConfigured: true,
      failedKey: "laptop",
      alreadyMoved: false,
    });
    expect(next).toMatchObject({ place: "cloud", key: null, usable: true });
  });

  it("keeps today's single computer when no record is stored", () => {
    const resolved = resolveComputerOrder({
      personOrder: null,
      devices: [{ ...laptop, access: "ask" }, tower],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(resolved.applied).toBe(false);
    expect(resolved.first).toMatchObject({ place: "cloud" });
  });

  it("accepts a forced cloud and leaves a bot order for a later lot", () => {
    const forced = resolveComputerOrder({
      personOrder: order,
      forcedCloud: true,
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(forced.first).toMatchObject({ place: "cloud" });
    const ignored = resolveComputerOrder({
      personOrder: order,
      botOrder: ["cloud"],
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(ignored.first).toMatchObject({ key: "laptop" });
  });
});
