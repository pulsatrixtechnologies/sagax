import { describe, expect, it } from "vitest";
import { createRoutineReadinessComputers, type Host } from "./routine-readiness-computers.ts";

// #7933: the person's default is their own computer, first in their order,
// set to Always allow and connected. The check's computer rows follow the
// bot's own computer setting before that order, as the routine's page does.
const ADA = "pr_ada";
const routine = { botId: "nimbus", prompt: "Look.", runOn: "maus" };

function setup(over: { bot?: Record<string, unknown>; organization?: boolean; state?: string; order?: string[]; online?: boolean; vm?: boolean } = {}) {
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
      devices: () => [{ key: "tower", name: "Tower", kind: "computer", online: over.online ?? true, access: "always" }],
      orderOf: () => over.order ?? ["computer:tower", "cloud"],
      localVmKeys: () => new Set<string>(over.vm ? ["tower"] : []),
    },
    userSandbox: over.organization === false ? null : {
      status: async (principal: string) => { probes.push(principal); return { state: over.state ?? "running" }; },
    },
  };
  const rows = (requires?: { computer: boolean }) => createRoutineReadinessComputers(() => host)({ ...routine, ...(requires ? { requires } : {}) }, { botId: "nimbus" }, new AbortController().signal);
  return { rows, probes, host };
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

  // This test first expected Requires computer to read the cloud here. A run
  // of this bot starts on the person's connected computer, first in their
  // order, so that computer is the one the run needs (the review of #7933:
  // the needed row comes from the place a run starts on). The cloud is not
  // asked: stopped, it would hold a run that never uses it.
  it("a bot with no computer setting keeps the person's computers, and Requires computer waits for the one a run starts on", async () => {
    expect(await setup().rows()).toEqual([{ name: "Tower", online: true }]);
    const asleep = setup({ state: "stopped" });
    expect(await asleep.rows({ computer: true })).toEqual([{ name: "Tower", online: true, needed: true }]);
    expect(asleep.probes).toEqual([]);
  });

  // The review's scenario: Cloud first in the person's order, their computer
  // connected in Always allow, a bot whose own order is their computers then
  // the cloud with no computer setting beside it, Requires computer on and
  // the cloud stopped. The run starts on the connected computer.
  it("a stopped cloud does not hold a Requires computer run that starts on the person's connected computer", async () => {
    const h = setup({ bot: { computerOrder: ["computers", "cloud"] }, order: ["cloud", "computer:tower"], state: "stopped" });
    const rows = await h.rows({ computer: true });
    expect(rows).toEqual([{ name: "Tower", online: true, needed: true }]);
    expect(rows.some((row: { needed?: boolean; online?: boolean }) => row.needed && row.online === false)).toBe(false);
    expect(h.probes).toEqual([]);
  });

  it("the same run on the computer that hosts the bot's Local VM waits for that computer", async () => {
    const h = setup({ bot: { computerOrder: ["vm", "cloud"] }, vm: true, state: "stopped" });
    expect(await h.rows({ computer: true })).toEqual([{ name: "Tower", online: true, needed: true }]);
    expect(h.probes).toEqual([]);
  });

  // The other way round: the person's computer first in their order, a bot
  // whose own order falls through a Local VM nobody registered to the cloud.
  // The run starts in the cloud, which wakes when the run needs it: the same
  // rule as a person whose own order starts in the cloud.
  it("a run whose bot order falls through to the cloud counts the cloud it will wake, Requires computer on", async () => {
    const h = setup({ bot: { computerOrder: ["vm", "cloud"] }, state: "stopped" });
    expect(await h.rows({ computer: true })).toEqual([{ name: "Tower", online: true, needed: false }, { name: "Cloud computer", online: true, needed: true }]);
    expect(h.probes).toEqual([]);
  });

  it("a run with the person's computer offline falls to the cloud it will wake", async () => {
    const away = setup({ bot: { computerOrder: ["computers", "cloud"] }, online: false, state: "stopped" });
    expect(await away.rows({ computer: true })).toEqual([{ name: "Tower", online: false, needed: false }, { name: "Cloud computer", online: true, needed: true }]);
    expect(away.probes).toEqual([]);
  });

  it("a personal server with no organization lists this computer only", async () => {
    const solo = setup({ organization: false, bot: { computerOrder: ["vm", "cloud"] } });
    expect(await solo.rows()).toEqual([{ name: "Tower", online: true }]);
    expect(solo.probes).toEqual([]);
  });

  // #7933 second review: a delegated run works on the bot owner's computers
  // and cloud (routineTurnPerson), so its check reads the owner's, and the
  // person it runs as sees no computer name.
  it("a routine that runs as someone else is judged on the bot owner's computers", async () => {
    const h = setup({ state: "stopped" });
    h.host.effectiveRunAs = () => "pr_grace";
    h.host.desktopBridges.devices = (person: string) => person === ADA
      ? [{ key: "tower", name: "Tower", kind: "computer", online: true, access: "always" }]
      : [{ key: "grace-pc", name: "Grace PC", kind: "computer", online: false, access: "always" }];
    h.host.desktopBridges.orderOf = (person: string) => person === ADA ? ["computer:tower", "cloud"] : ["computer:grace-pc", "cloud"];
    expect(await h.rows({ computer: true })).toEqual([{ name: "Computer", online: true, needed: true }]);
    expect(h.probes).toEqual([]);
  });
});
