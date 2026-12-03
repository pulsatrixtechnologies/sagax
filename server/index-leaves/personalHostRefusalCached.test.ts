// The mount's address check, answered per person: the same Tailscale address
// is reachable in the turn of the person whose network it is and refused in
// another person's, on the same server, in the same minute. Example names only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AUTH_KEY_PREFIX } from "../../shared/bot-tailscale.ts";
import { BotTailscaleService, botTailscaleScope } from "../bots/bot-tailscale.ts";
import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import { createPersonalHostAnswerCached, createPersonalHostRefusalCached, personalHostRefusalReasonCached } from "./personalHostRefusalCached.ts";

const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";
/** what the check remembers for one person and address, and for how long */
type HostChecks = Map<string, { at: number; route: string; refused: boolean; reason: string | null }>;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-host-refusal-"));
  dirs.push(dir);
  return dir;
}

/** One person's bot computer, on their own tailnet. */
async function joinTailnet(dataDir: string, principalId: string): Promise<void> {
  const exec: SandboxTailscaleExec = {
    async exec(input) {
      if (input.argv[1] === "status") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({ BackendState: "Running", Self: { HostName: "workstation", DNSName: "workstation.example.ts.net", TailscaleIPs: ["100.64.9.9"] } }),
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
  const service = new BotTailscaleService(dataDir, { sandboxExecFor: async () => exec });
  const scope = botTailscaleScope(true, principalId)!;
  await service.setup(scope, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
  await service.join(scope, { computerId: `sandbox:${principalId}`, keyKind: "ephemeral" });
}

/** `routeReady`: this launch can dial a tailnet address (the route lot,
 * docs/plans/2026-12-01-personal-mcp-tailnet.md); without it no turn mounts one. */
function host(dataDir: string, options: { routeReady?: boolean } = {}, checks: HostChecks = new Map()) {
  return {
    IDENTITY: { kind: "perspicax" },
    DATA_DIR: dataDir,
    ...(options.routeReady ? { tailnetRouteReady: true } : {}),
    personalHostChecks: checks,
  };
}

describe("personalHostRefusalCached", () => {
  it("takes the tailnet address for its person and refuses it for another", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir, { routeReady: true }));
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    // the cached answer is that person's own, not the first one written
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
  });

  it("never takes anyone's network for a server with no person (a plugin's own)", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir, { routeReady: true }));
    expect(await check(TAILNET_URL)).toBe(true);
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
  });

  it("answers the same for every person off the tailnet: public in, private out", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir));
    // a literal address: no name to resolve, so the check never needs DNS
    expect(await check("https://140.82.112.21/mcp", "pr_ada")).toBe(false);
    expect(await check("https://140.82.112.21/mcp", "pr_nimbus")).toBe(false);
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check("https://127.0.0.1:9001/mcp", principal), principal).toBe(true);
      expect(await check("http://10.0.0.5:9001/mcp", principal), principal).toBe(true);
    }
  });

  it("refuses a tailnet address for a person with nothing stored", async () => {
    const check = createPersonalHostRefusalCached(() => host(tempDir(), { routeReady: true }));
    expect(await check(TAILNET_URL, "pr_ada")).toBe(true);
  });

  // The reason of a refusal travels with it, because the three facts are three
  // different things for the person to fix: their network is off, this launch
  // has no path into it yet, or the address is private to this server. A
  // tailnet address never reads as the last one.
  it("keeps the reason of each refusal, so a tailnet address is never called a private address", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const noPath: HostChecks = new Map();
    const onPath: HostChecks = new Map();
    const noPathCheck = createPersonalHostRefusalCached(() => host(dir, {}, noPath));
    const onPathCheck = createPersonalHostRefusalCached(() => host(dir, { routeReady: true }, onPath));
    const reasonOn = (checks: HostChecks, principal: string, url: string) => personalHostRefusalReasonCached({ personalHostChecks: checks }, principal, url);

    // their network is up, this launch cannot dial it yet
    expect(await noPathCheck(TAILNET_URL, "pr_ada")).toBe(true);
    expect(reasonOn(noPath, "pr_ada", TAILNET_URL)).toBe("route_not_ready");
    // their node is not on that network: another reason, still not a private address
    expect(await onPathCheck(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reasonOn(onPath, "pr_nimbus", TAILNET_URL)).toBe("tailnet_off");
    // an address private to this server keeps its own word
    expect(await onPathCheck("https://127.0.0.1:9001/mcp", "pr_ada")).toBe(true);
    expect(reasonOn(onPath, "pr_ada", "https://127.0.0.1:9001/mcp")).toBe("private_address");
    // an address that mounts, and one nobody has asked about, have nothing to say
    expect(await onPathCheck(TAILNET_URL, "pr_ada")).toBe(false);
    expect(reasonOn(onPath, "pr_ada", TAILNET_URL)).toBeUndefined();
    expect(reasonOn(onPath, "pr_ada", "http://laptop.example.ts.net:9002/mcp")).toBeUndefined();
  });

  // The path into their network is what makes a tailnet address mountable:
  // until a launch has it, the address is saved and stays out of every turn,
  // even the turn of the person whose network is up.
  it("keeps a tailnet address out of every turn while this launch has no path to it", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir));
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check(TAILNET_URL, principal), principal).toBe(true);
    }
    // a public address mounts either way, route or no route
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check("https://140.82.112.21/mcp", principal), principal).toBe(false);
    }
  });

  // A launch can look at the address before its path into their network is up.
  // The refusal that only said "no path yet" must not then sit in the cache for
  // the five minutes an answer is kept: the person's node was up the whole
  // time, and their server would stay out of their turns on a stale fact.
  it("mounts a tailnet address the minute this launch gets a path to it", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const checks: HostChecks = new Map();
    let routeReady = false;
    const check = createPersonalHostRefusalCached(() => host(dir, { routeReady }, checks));
    const reason = (principal: string, url = TAILNET_URL) => personalHostRefusalReasonCached({ personalHostChecks: checks }, principal, url);

    expect(await check(TAILNET_URL, "pr_ada")).toBe(true);
    expect(reason("pr_ada")).toBe("route_not_ready");
    // the path arrives: the next look answers again, in the same minute
    routeReady = true;
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(reason("pr_ada")).toBeUndefined();
    // a refusal of another reason keeps its minutes: their node being off is
    // not a fact a path arriving fixes, and the mount would answer the same
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reason("pr_nimbus")).toBe("tailnet_off");
    routeReady = false;
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reason("pr_nimbus")).toBe("tailnet_off");
  });

  // The mount takes the route from the answer of the check, never from a second
  // reading of the address: one evaluation says both where the call goes and
  // whether it may.
  it("carries the route its check chose with every answer, cached or not", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const answer = createPersonalHostAnswerCached(() => host(dir, { routeReady: true }));
    expect(await answer(TAILNET_URL, "pr_ada")).toEqual({ route: "tailnet", refused: false, reason: null });
    expect(await answer(TAILNET_URL, "pr_ada")).toEqual({ route: "tailnet", refused: false, reason: null });
    // no node of theirs: the host would dial it, and http never goes in the clear
    expect(await answer(TAILNET_URL, "pr_nimbus")).toEqual({ route: "host", refused: true, reason: "tailnet_off" });
    expect(await answer("https://140.82.112.21/mcp", "pr_ada")).toEqual({ route: "host", refused: false, reason: null });
    expect(await answer("https://127.0.0.1:9001/mcp", "pr_ada")).toEqual({ route: "host", refused: true, reason: "private_address" });
  });
});
