import { describe, expect, it } from "vitest";

import {
  cleanBotOrderTokens, computerFromOrder, effectiveBotOrder, expandBotOrder, expandPersonOrder, nextOrderPlace, orderFromComputer, reconcileComputerPlace, resolveComputerOrder, type ComputerOrderDevice,
} from "./computer-order.ts";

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

  it("accepts a forced cloud ahead of a bot order", () => {
    const forced = resolveComputerOrder({
      personOrder: order,
      botOrder: ["computers"],
      forcedCloud: true,
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(forced.first).toMatchObject({ place: "cloud" });
  });
});

describe("a bot's own computer order (D-20261207-056)", () => {
  const withVm = (device: ComputerOrderDevice, localVm = true): ComputerOrderDevice => ({ ...device, localVm });

  it("reads today's places as orders, and an order back as the place an older client sees", () => {
    expect(orderFromComputer(undefined)).toBeNull();
    expect(orderFromComputer("off")).toBeNull();
    expect(orderFromComputer("browser")).toBeNull();
    expect(orderFromComputer("cloud")).toEqual(["cloud", "computers"]);
    expect(orderFromComputer("local")).toEqual(["computers"]);
    expect(orderFromComputer("vm")).toEqual(["vm"]);
    expect(computerFromOrder(null)).toBeUndefined();
    expect(computerFromOrder(["cloud", "computers"])).toBe("cloud");
    expect(computerFromOrder(["computers", "cloud"])).toBeUndefined();
    expect(computerFromOrder(["vm"])).toBe("vm");
    expect(computerFromOrder(["vm", "computers"])).toBe("local");
    expect(computerFromOrder(["computers"])).toBe("local");
    expect(computerFromOrder(["cloud"])).toBe("cloud");
    expect(effectiveBotOrder({ computer: "off", computerOrder: ["cloud"] })).toBeNull();
    expect(effectiveBotOrder({ computer: "cloud" })).toEqual(["cloud", "computers"]);
    expect(effectiveBotOrder({ computerOrder: ["vm", "cloud"] })).toEqual(["vm", "cloud"]);
    expect(cleanBotOrderTokens(["computers", "nope", "computers", "vm", "computer:laptop"])).toEqual(["computers", "vm", "computer:laptop"]);
  });

  it("uses only the bot's selection: cloud first, then the person's computers, and not a computer left out", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      botOrder: ["cloud", "computers"],
      devices: [{ ...laptop, online: false }, tower],
      kind: "asked",
      sandboxConfigured: false,
    });
    expect(resolved.tokens).toEqual(["cloud", "computer:laptop", "computer:tower"]);
    expect(resolved.first).toMatchObject({ key: "tower" });
    const cloudFirst = resolveComputerOrder({
      personOrder: order,
      botOrder: ["cloud"],
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(cloudFirst.first).toMatchObject({ place: "cloud" });
    expect(cloudFirst.tokens).toEqual(["cloud"]);
  });

  it("skips Ask each time for a routine inside the bot's selection", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      botOrder: ["computers", "cloud"],
      devices: [{ ...laptop, access: "ask" }, tower],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(resolved.candidates.find((candidate) => candidate.key === "laptop")).toMatchObject({ reason: "ask" });
    expect(resolved.first).toMatchObject({ key: "tower" });
  });

  it("puts the Local VM on the first computer that registered one", () => {
    const resolved = resolveComputerOrder({
      personOrder: order,
      botOrder: ["vm", "cloud"],
      devices: [withVm(laptop, false), withVm({ ...tower, online: false })],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.first).toMatchObject({ place: "cloud" });
    const ready = resolveComputerOrder({
      personOrder: order,
      botOrder: ["vm"],
      devices: [withVm({ ...laptop, online: false }), withVm(tower)],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(ready.first).toMatchObject({ place: "local_vm", key: "tower", usable: true });
    const none = resolveComputerOrder({
      personOrder: null,
      botOrder: ["vm"],
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(none.first).toBeNull();
    expect(none.candidates[0]).toMatchObject({ reason: "unavailable" });
  });

  it("ignores an unknown computer and does not add one the selection left out", () => {
    expect(expandBotOrder(["computer:ghost", "computer:tower"], order, [laptop, tower])).toEqual(["computer:tower"]);
    const resolved = resolveComputerOrder({
      personOrder: order,
      botOrder: ["computer:laptop"],
      devices: [{ ...laptop, online: false }, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(resolved.tokens).toEqual(["computer:laptop"]);
    expect(resolved.first).toBeNull();
  });

  it("keeps a saved order when an older client writes the same mirror, and replaces it when the value changes", () => {
    const flipped = { computer: undefined, computerOrder: ["computers", "cloud"] };
    expect(reconcileComputerPlace(flipped, { computer: null }, { computer: true, order: false })).toEqual({
      computer: undefined,
      computerOrder: ["computers", "cloud"],
    });
    expect(reconcileComputerPlace({ computer: "cloud" }, { computer: "cloud" }, { computer: true, order: false })).toEqual({
      computer: "cloud",
      computerOrder: undefined,
    });
    expect(reconcileComputerPlace(flipped, { computer: "local" }, { computer: true, order: false })).toEqual({
      computer: "local",
      computerOrder: ["computers"],
    });
    expect(reconcileComputerPlace({ computer: "off", computerOrder: ["cloud", "computers"] }, { computerOrder: ["vm", "cloud"] }, { computer: false, order: true })).toEqual({
      computer: undefined,
      computerOrder: ["vm", "cloud"],
    });
    expect(reconcileComputerPlace({ computer: "cloud", computerOrder: ["cloud", "computers"] }, { computer: "off" }, { computer: true, order: false })).toEqual({
      computer: "off",
      computerOrder: undefined,
    });
    expect(reconcileComputerPlace({ computer: "local" }, { computerOrder: null }, { computer: false, order: true })).toEqual({
      computer: undefined,
      computerOrder: undefined,
    });
    expect(reconcileComputerPlace({ computer: "cloud" }, { computerOrder: ["nope"] }, { computer: false, order: true })).toEqual({
      error: "computerOrder must list computers, vm, cloud, or computer:<name>",
    });
    expect(reconcileComputerPlace({ computer: "browser" }, { computer: "browser" }, { computer: true, order: false })).toEqual({
      computer: "browser",
      computerOrder: undefined,
    });
    expect(reconcileComputerPlace({ computer: "local", computerOrder: ["computers"] }, { computer: "browser" }, { computer: true, order: false })).toEqual({
      computer: "browser",
      computerOrder: undefined,
    });
  });
});
