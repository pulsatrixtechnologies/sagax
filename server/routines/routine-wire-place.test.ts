import { describe, expect, it } from "vitest";
import { routineWirePlace, type Host } from "./routine-wire-place.ts";

// #7933 review: the place is resolved on the server and read by the routine's
// pages. A teammate of a cloud-only bot gets Cloud, never "This computer",
// and no device name rides for anyone.
const ADA = "pr_ada";
const tower = { key: "tower", name: "Tower", kind: "computer", online: true, access: "always" };

function setup(over: { bot?: Record<string, unknown>; cloudOnly?: boolean; order?: string[] | null; devices?: Array<Record<string, unknown>> | null } = {}) {
  const host: Host = {
    IDENTITY: { kind: "perspicax" },
    store: { bot: (id: string) => id === "nimbus" ? { id, computer: "local", computerOrder: ["computer:tower", "cloud"], ...over.bot } : undefined },
    effectiveRunAs: () => ADA,
    cloudOnlyBot: () => over.cloudOnly === true,
    desktopBridges: {
      devices: () => over.devices ?? [tower],
      orderOf: () => over.order ?? ["computer:tower", "cloud"],
      localVmKeys: () => new Set<string>(),
    },
    userSandbox: { status: async () => ({ state: "running" }) },
  };
  return host;
}

const routine = { id: "r1", botId: "nimbus", runOn: "maus" };

describe("the place a routine page reads, resolved on the server (#7933 review)", () => {
  it("a cloud-only bot shows the cloud to whoever reads it, never a computer of the viewer", () => {
    // The bot's own setting says a computer, but only the server knows it is held in the cloud.
    expect(routineWirePlace(setup({ cloudOnly: true }), routine)).toEqual({ token: "cloud", place: "cloud", name: null, used: true, reason: null });
  });

  // #7933 second review: the whole object, token included. A computer's key
  // is its name in lower case, so the token is the kind of place only.
  it("a computer bot resolves to its computer's place, without the device name or key", () => {
    const place = routineWirePlace(setup(), routine);
    expect(place).toEqual({ token: "this_computer", place: "this_computer", name: null, used: true, reason: null });
    expect(JSON.stringify(place)).not.toContain("tower");
  });

  it("a bot whose order reaches the cloud resolves to the cloud", () => {
    expect(routineWirePlace(setup({ bot: { computer: null, computerOrder: ["vm", "cloud"] } }), routine)).toMatchObject({ place: "cloud", used: true });
  });

  it("a cloud routine is the cloud whatever the bot says", () => {
    expect(routineWirePlace(setup(), { ...routine, runOn: "cloud" })).toMatchObject({ place: "cloud", used: true });
  });

  it("a bot that is not here, or a server that cannot read devices, answers nothing", () => {
    expect(routineWirePlace(setup(), { ...routine, botId: "gone" })).toBeNull();
    // The bridge knows the person's computers even without this read.
    expect(routineWirePlace(setup({ devices: null }), routine)).toMatchObject({ place: "this_computer" });
    expect(routineWirePlace(setup({ order: null }), routine)).toMatchObject({ place: "this_computer" });
  });

  // A routine's turn uses the bot owner's order and computers whatever its
  // runAs says (server/turns/start-turn-prepare-admit.ts): the page reads the
  // same person, not the one it runs as.
  it("a routine that runs as someone else resolves with the bot owner's order", () => {
    const host = setup({ bot: { computer: null, computerOrder: null } });
    host.effectiveBotOwner = () => ADA;
    host.effectiveRunAs = () => "pr_grace";
    host.desktopBridges.orderOf = (person: string) => person === ADA ? ["cloud", "computer:tower"] : ["computer:tower", "cloud"];
    expect(routineWirePlace(host, { ...routine, runAs: "pr_grace" })).toMatchObject({ place: "cloud", used: true });
  });

  it("a failed resolution answers nothing, never throws", () => {
    const host = setup();
    host.desktopBridges.orderOf = () => { throw new Error("bridge gone"); };
    expect(routineWirePlace(host, routine)).toBeNull();
  });
});