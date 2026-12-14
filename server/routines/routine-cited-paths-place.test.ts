import { describe, expect, it } from "vitest";
import { citedPathsLook, createRoutineCitedPathWarnings, type Host } from "./routine-cited-paths-place.ts";

// #7933, from the issue's steps: the person's default is their own computer
// (first in their order, Always allow, connected); the bot runs on the
// organization server with its computer set to Cloud; the routine follows
// the bot (runOn "maus") and cites a script that exists in the person's
// server environment, not on the server's own disk.
const ADA = "pr_ada";
const GRACE = "pr_grace";
const SCRIPT = "/workspace/scripts/wren-report.sh";
const routine = { botId: "nimbus", prompt: `Run ${SCRIPT} every morning.`, runOn: "maus" };

function setup(over: {
  bot?: Record<string, unknown>;
  organization?: boolean;
  machine?: boolean;
  state?: string;
  sandbox?: boolean;
  present?: string[];
  cloudOnly?: boolean;
  owner?: string;
  runAs?: string;
} = {}) {
  const execs: Array<{ principal: string; argv: string[]; botId: string }> = [];
  const present = new Set(over.present ?? [SCRIPT]);
  const runAsPerson = over.runAs ?? ADA;
  const host: Host = {
    IDENTITY: { kind: over.organization === false ? "local" : "perspicax" },
    store: { bot: (id: string) => id === "nimbus" ? { id, computer: "cloud", computerOrder: ["cloud", "computers"], ...over.bot } : undefined },
    approvalHostOf: () => ({ kind: over.machine ? "machine" : "fleet" }),
    // A routine's turn works in the bot owner's environment whatever its runAs
    // says (server/sandbox/user-sandbox-routing.ts).
    effectiveBotOwner: () => over.owner ?? ADA,
    effectiveRunAs: () => runAsPerson,
    cloudOnlyBot: () => over.cloudOnly === true,
    desktopBridges: {
      devices: (person: string) => person === (over.owner ?? ADA)
        ? [{ key: "tower", name: "Tower", kind: "computer", online: true, access: "always" }]
        : [{ key: "grace-machine", name: "Grace", kind: "computer", online: true, access: "always" }],
      orderOf: (person: string) => person === (over.owner ?? ADA) ? ["computer:tower", "cloud"] : ["computer:grace-machine", "cloud"],
      localVmKeys: () => new Set<string>(),
    },
    userSandbox: over.sandbox === false ? null : {
      status: async () => ({ state: over.state ?? "running" }),
      exec: async (principal: string, input: { argv: string[] }, botId: string) => {
        execs.push({ principal, argv: input.argv, botId });
        const paths = input.argv.slice(input.argv.indexOf("sagax-cited-paths") + 1);
        return { exitCode: 0, stdout: paths.map((path) => present.has(path) ? "1" : "0").join("\n") + "\n", stderr: "", truncated: false, timedOut: false };
      },
    },
  };
  return { warnings: createRoutineCitedPathWarnings(() => host), execs, host };
}

describe("run_routine check looks where the routine will run (#7933)", () => {
  it("a Cloud bot's script is looked for in the person's server environment, and found", async () => {
    const h = setup();
    expect(await h.warnings(routine, ADA)).toEqual([]);
    expect(h.execs).toHaveLength(1);
    expect(h.execs[0]).toMatchObject({ principal: ADA, botId: "nimbus" });
    // the path rides as an argument, never inside the script text
    expect(h.execs[0]?.argv.at(-1)).toBe(SCRIPT);
    expect(h.execs[0]?.argv[2]).not.toContain(SCRIPT);
  });

  it("a script that is not in the environment is missing there, said so", async () => {
    const h = setup({ present: [] });
    expect(await h.warnings(routine, ADA)).toEqual([{
      code: "path_missing", path: SCRIPT, line: 1,
      message: `Line 1 cites ${SCRIPT}, which cannot be found in the server environment this routine runs in. The run still starts.`,
    }]);
  });

  it("an environment that is not running is never started: the path is not checked, not missing", async () => {
    const h = setup({ state: "stopped" });
    const warnings = await h.warnings(routine, ADA);
    expect(warnings).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(warnings[0]?.message).toContain("is not running now, and the check does not start it");
    expect(h.execs).toEqual([]);
  });

  it("someone else than the person it runs as never has that person's environment read", async () => {
    const h = setup();
    const warnings = await h.warnings(routine, "pr_admin");
    expect(warnings).toEqual([expect.objectContaining({ code: "path_unchecked" })]);
    expect(warnings[0]?.message).toContain("another person's server environment");
    expect(h.execs).toEqual([]);
    expect((await h.warnings(routine, undefined))[0]?.code).toBe("path_unchecked");
  });

  it("a routine that runs on the person's own computer is said as not checked", async () => {
    for (const bot of [{ computer: "local", computerOrder: ["computers"] }, { computer: "vm", computerOrder: ["vm"] }, { computer: undefined, computerOrder: undefined }]) {
      const h = setup({ bot });
      const warnings = await h.warnings(routine, ADA);
      expect(warnings).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
      expect(warnings[0]?.message).toContain("the person's own computer");
      expect(h.execs).toEqual([]);
    }
  });

  it("a bot's own order that ends in the cloud is looked for there", async () => {
    const h = setup({ bot: { computer: undefined, computerOrder: ["vm", "cloud"] } });
    expect(await h.warnings(routine, ADA)).toEqual([]);
    expect(h.execs).toHaveLength(1);
  });

  it("a cloud routine and a cloud-only bot are looked for in the environment too", async () => {
    const cloudRun = setup({ bot: { computer: "local", computerOrder: ["computers"] } });
    expect(await cloudRun.warnings({ ...routine, runOn: "cloud" }, ADA)).toEqual([]);
    expect(cloudRun.execs).toHaveLength(1);
    const cloudOnly = setup({ bot: { computer: "local", computerOrder: ["computers"] }, cloudOnly: true });
    expect(await cloudOnly.warnings(routine, ADA)).toEqual([]);
    expect(cloudOnly.execs).toHaveLength(1);
  });

  // #7933 review: the turn's real destination first. A routine that runs as
  // someone other than its bot's owner still works in the owner's
  // environment, so the path is looked for there, in that person's order,
  // when the owner asks. The person it runs as never reads the owner's
  // environment, and never their own in its place: not checked, with why.
  it("a routine that runs as someone else has its paths read in the bot owner's environment", async () => {
    const h = setup({ owner: ADA, runAs: GRACE });
    expect(await h.warnings({ ...routine, runAs: GRACE }, ADA)).toEqual([]);
    expect(h.execs).toHaveLength(1);
    expect(h.execs[0]?.principal).toBe(ADA);
    const missing = setup({ owner: ADA, runAs: GRACE, present: [] });
    expect(await missing.warnings({ ...routine, runAs: GRACE }, ADA)).toEqual([expect.objectContaining({ code: "path_missing", path: SCRIPT })]);
    expect(missing.execs[0]?.principal).toBe(ADA);
  });

  it("the person a routine runs as reads no environment for it: not checked, with the reason", async () => {
    const h = setup({ owner: ADA, runAs: GRACE, present: [] });
    const warnings = await h.warnings({ ...routine, runAs: GRACE }, GRACE);
    expect(warnings).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(warnings[0]?.message).toContain("another person's server environment");
    expect(h.execs).toEqual([]);
  });

  it("a bot with its computer off, or a server with no environment, has no place to read", async () => {
    expect((await setup({ bot: { computer: "off", computerOrder: undefined } }).warnings(routine, ADA))[0]?.message).toContain("no computer the check can read");
    const none = setup({ sandbox: false });
    expect((await none.warnings({ ...routine, runOn: "cloud" }, ADA))[0]?.code).toBe("path_unchecked");
  });

  it("a personal server with no organization keeps its own disk, and skips a cloud run and a bot on another computer", async () => {
    const solo = setup({ organization: false });
    expect(await solo.warnings(routine, undefined)).toEqual([expect.objectContaining({ code: "path_missing", path: SCRIPT })]);
    expect(solo.execs).toEqual([]);
    expect(await solo.warnings({ ...routine, runOn: "cloud" }, undefined)).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(await setup({ machine: true }).warnings(routine, ADA)).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(await setup().warnings({ ...routine, botId: "gone" }, ADA)).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
  });

  it("a machine-hosted bot, a personal cloud run and a failed lookup answer not checked with the reason, never silence", async () => {
    const machine = await setup({ machine: true }).warnings(routine, ADA);
    expect(machine).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(machine[0]?.message).toContain("its own machine");
    const cloud = await setup({ organization: false }).warnings({ ...routine, runOn: "cloud" }, undefined);
    expect(cloud).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(cloud[0]?.message).toContain("runs in the cloud");
    const gone = await setup().warnings({ ...routine, botId: "gone" }, ADA);
    expect(gone).toEqual([expect.objectContaining({ code: "path_unchecked", path: SCRIPT })]);
    expect(gone[0]?.message).toContain("not found here");
    // the same through the direct entry point: no case answers an empty list
    for (const [over, run] of [[{ machine: true }, routine], [{ organization: false }, { ...routine, runOn: "cloud" }]] as const) {
      const look = citedPathsLook(setup(over).host, run, ADA);
      expect(look).toEqual(expect.objectContaining({ kind: "unreachable" }));
      expect((look as { why?: string }).why).toBeTruthy();
    }
  });
});
