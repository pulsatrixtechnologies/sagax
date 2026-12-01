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
import { createPersonalHostRefusalCached } from "./personalHostRefusalCached.ts";

const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";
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
function host(dataDir: string, options: { routeReady?: boolean } = {}) {
  return {
    IDENTITY: { kind: "perspicax" },
    DATA_DIR: dataDir,
    ...(options.routeReady ? { tailnetRouteReady: true } : {}),
    personalHostChecks: new Map<string, { at: number; refused: boolean }>(),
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
});
