import { describe, expect, it } from "vitest";
import { routineRunPlace } from "./routine-run-place.ts";
import { turnStart, type TurnStartInput } from "./turn-start.ts";

// The review of #7933: one rule decides where a turn starts, and the routine
// pages read it. These are the cases the page used to settle by itself.
const ask = { key: "laptop", online: true, access: "ask" as const };
const always = { key: "tower", online: true, access: "always" as const };

function start(over: Partial<TurnStartInput> = {}) {
  const read: string[] = [];
  const result = turnStart({
    organization: true,
    forcedCloud: false,
    person: true,
    principal: true,
    bot: {},
    worksOn: { auto: true },
    pinned: false,
    wanted: () => { read.push("wanted"); return null; },
    personOrder: ["computer:laptop", "computer:tower", "cloud"],
    devices: [ask, always],
    kind: "routine",
    sandboxConfigured: true,
    desktopConnected: () => { read.push("connected"); return true; },
    desktopUnattended: () => { read.push("unattended"); return true; },
    browserAvailable: false,
    ...over,
  });
  return { ...result, read };
}

describe("where a turn starts, one rule for the turn and the routine pages (#7933)", () => {
  it("a routine of a bot kept on This computer skips the computer that asks and holds the next one", () => {
    const kept = start({ bot: { computer: "local", computerOrder: ["computer:laptop", "computer:tower"] }, worksOn: { auto: false, fixed: "local" } });
    expect(kept.works).toEqual({ auto: false, fixed: "local" });
    expect(kept.admission?.pinKey).toBe("tower");
    expect(kept.start).toBeNull();
    // Nothing of Auto is read for a turn that is not Auto.
    expect(kept.read).toEqual([]);
    // The same bot answering the person's own message may use the computer that asks.
    expect(start({ bot: { computer: "local", computerOrder: ["computer:laptop", "computer:tower"] }, worksOn: { auto: false, fixed: "local" }, kind: "asked" }).admission?.pinKey).toBe("laptop");
  });

  it("a Local VM listed before the person's computers is the start, though the setting beside it reads This computer", () => {
    const vm = start({ bot: { computer: "local", computerOrder: ["vm", "computers"] }, worksOn: { auto: false, fixed: "local" }, devices: [ask, { ...always, localVm: true }] });
    expect(vm.works).toEqual({ auto: true });
    expect(vm.start?.target).toBe("local_vm");
    expect(vm.admission?.pinKey).toBe("tower");
  });

  it("a selection with nothing usable stays on its first computer and never falls to the cloud", () => {
    const held = start({ bot: { computerOrder: ["computer:laptop", "vm"] }, devices: [{ ...ask, online: false }, always] });
    expect(held.start?.target).toBe("this_computer");
    expect(held.admission?.pinKey).toBe("laptop");
  });

  it("a place pinned from the Computer menu is where the turn starts, before the bot's own order", () => {
    const pinned = start({ bot: { computerOrder: ["computers", "cloud"] }, worksOn: { auto: false, fixed: "cloud" }, pinned: true });
    expect(pinned.pinnedStart).toBe("cloud");
    expect(pinned.start).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    // The thread's own workspace is not asked when a pin already answers.
    expect(pinned.read).not.toContain("wanted");
    // A pinned place that cannot be used gives way to the order.
    const noCloud = start({ bot: { computerOrder: ["computers", "cloud"] }, worksOn: { auto: false, fixed: "cloud" }, pinned: true, sandboxConfigured: false });
    expect(noCloud.start).toEqual({ target: "this_computer", wanted: "cloud", fallback: "unavailable" });
  });

  it("the place a thread was opened with wins over the order when it can be used", () => {
    const wanted = start({ bot: { computerOrder: ["computers", "cloud"] }, wanted: () => "cloud" });
    expect(wanted.start).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    expect(start({ bot: { computerOrder: ["computers", "cloud"] } }).start?.target).toBe("this_computer");
  });

  it("a turn held in the cloud reads no order, and a turn with nobody to work for starts nowhere", () => {
    const forced = start({ forcedCloud: true, worksOn: { auto: false, fixed: "cloud" }, bot: { computerOrder: ["computers"] } });
    expect([forced.admission, forced.order, forced.start, forced.works]).toEqual([null, null, null, { auto: false, fixed: "cloud" }]);
    expect(start({ principal: false }).start).toBeNull();
    expect(start({ organization: false, bot: { computerOrder: ["computers"] } }).admission).toBeNull();
  });

  it("the person's saved order gives the step when the bot has no order of its own", () => {
    const own = start();
    expect(own.admission).toBeNull();
    expect(own.order).toEqual({ first: "this_computer", key: "tower" });
    expect(own.start?.target).toBe("this_computer");
  });

  it("the routine page names the place this rule gives", () => {
    const page = (bot: { computer?: "local" | "cloud" | "vm" | null; computerOrder?: string[] }, devices = [{ ...ask, name: "Laptop" }, { ...always, name: "Tower" }]) => routineRunPlace({
      runOn: "maus", botComputer: bot.computer ?? null, botOrder: bot.computerOrder ?? null, personOrder: ["computer:laptop", "computer:tower", "cloud"], devices, sandboxConfigured: true, hideNames: false,
    });
    expect(page({ computer: "local", computerOrder: ["computer:laptop", "computer:tower"] })).toEqual([{ token: "computer:tower", place: "this_computer", name: "Tower", used: true, reason: null }]);
    const vm = page({ computer: "local", computerOrder: ["vm", "computers"] }, [{ ...ask, name: "Laptop" }, { ...always, name: "Tower", localVm: true }]);
    expect(vm.find((entry) => entry.used)).toEqual({ token: "vm", place: "vm", name: null, used: true, reason: null });
    expect(vm.map((entry) => [entry.name ?? entry.place, entry.reason])).toEqual([["vm", null], ["Laptop", "ask"], ["Tower", null]]);
  });
});
