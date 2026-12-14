import { describe, expect, it } from "vitest";
import { createRoutineReadinessComputers, type Host } from "./routine-readiness-computers.ts";

// #7933: the person's default is their own computer, first in their order,
// set to Always allow and connected. The check's computer rows follow the
// bot's own computer setting before that order, as the routine's page does.
const ADA = "pr_ada";
const routine = { botId: "nimbus", prompt: "Look.", runOn: "maus" };

function setup(over: { bot?: Record<string, unknown>; organization?: boolean; state?: string } = {}) {
  const probes: string[] = [];
  const host: Host = {
    IDENTITY: { kind: over.organization === false ? "local" : "perspicax" },
    store: { bot: (id: string) => id === "nimbus" ? { id, ...over.bot } : undefined },
    effectiveRunAs: () => ADA,
    effectiveBotOwner: () => ADA,
    localPrincipalId: () => ADA,
    effectiveRemoteHosts: () => [],
    cloudOnlyBot: () => false,
    surfaceLabel: (surface: string) => surface === "cloud" ? "Cloud computer" : surface,
    selectableComputers: async () => [],
    sharedComputers: { status: () => [{ name: "Tower", online: true }] },
    desktopBridges: {
      devices: () => [{ key: "tower", name: "Tower", kind: "computer", online: true, access: "always" }],
      orderOf: () => ["computer:tower", "cloud"],
      localVmKeys: () => new Set<string>(),
    },
    userSandbox: over.organization === false ? null : {
      status: async (principal: string) => { probes.push(principal); return { state: over.state ?? "running" }; },
    },
  };
  const rows = (requires?: { computer: boolean }) => createRoutineReadinessComputers(() => host)({ ...routine, ...(requires ? { requires } : {}) }, { botId: "nimbus" }, new AbortController().signal);
  return { rows, probes };
}

describe("the check's computer rows follow the bot's own computer setting (#7933)", () => {
  it("a bot whose own order ends in the cloud counts the cloud, without waking it", async () => {
    const h = setup({ bot: { computerOrder: ["vm", "cloud"] } });
    expect(await h.rows()).toEqual([{ name: "Tower", online: true }, { name: "Cloud computer", online: true }]);
    expect(h.probes).toEqual([]);
  });

  it("a Cloud bot reads its cloud computer, and Requires computer marks it needed", async () => {
    const bot = { computer: "cloud", computerOrder: ["cloud", "computers"] };
    expect(await setup({ bot }).rows()).toEqual([{ name: "Tower", online: true, needed: false }, { name: "Cloud computer", online: true, needed: false }]);
    const asleep = setup({ bot, state: "stopped" });
    expect(await asleep.rows({ computer: true })).toEqual([{ name: "Tower", online: true, needed: false }, { name: "Cloud computer", online: false, needed: true }]);
    expect(asleep.probes).toEqual([ADA]);
  });

  it("a bot with no computer setting keeps the person's computers, and Requires computer reads the cloud", async () => {
    expect(await setup().rows()).toEqual([{ name: "Tower", online: true }]);
    expect(await setup().rows({ computer: true })).toEqual([{ name: "Tower", online: true, needed: false }, { name: "Cloud computer", online: true, needed: true }]);
  });

  it("a personal server with no organization lists this computer only", async () => {
    const solo = setup({ organization: false, bot: { computerOrder: ["vm", "cloud"] } });
    expect(await solo.rows()).toEqual([{ name: "Tower", online: true }]);
    expect(solo.probes).toEqual([]);
  });
});
