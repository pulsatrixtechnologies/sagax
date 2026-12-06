// What a person may save as their own MCP server, when the address lives on a
// Tailscale network: their own network has to be connected here, and another
// person's is never enough. Example names and addresses only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AUTH_KEY_PREFIX } from "../../shared/bot-tailscale.ts";
import { BotTailscaleService, botTailscaleScope } from "../bots/bot-tailscale.ts";
import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import { PersonConnectionsError } from "../people/person-connections.ts";
import { createAddPersonalMcpServer } from "./addPersonalMcpServer.ts";

const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";
const PUBLIC_URL = "https://140.82.112.21/mcp";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE;
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-add-personal-"));
  dirs.push(dir);
  return dir;
}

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

function host(dataDir: string, options: { environments?: boolean; desktopConnected?: string[]; desktopOutdated?: string[]; networkOff?: string[] } = {}) {
  const added: Array<{ principalId: string; name: string; url: string }> = [];
  return {
    added,
    h: {
      PersonConnectionsError,
      cfg: { mcpServers: {} },
      IDENTITY: { kind: "perspicax" },
      DATA_DIR: dataDir,
      ...(options.environments === false ? {} : { userSandbox: {} }),
      // whose own computer is dialled through its own desktop tunnel right now
      desktopTunnels: {
        connected: (principalId: string) => (options.desktopConnected ?? []).includes(principalId),
        opensOwnMcp: (principalId: string) => (options.desktopConnected ?? []).includes(principalId) && !(options.desktopOutdated ?? []).includes(principalId),
      },
      workplacePreference: (principalId: string) => ({ network: (options.networkOff ?? []).includes(principalId) ? "off" : "all" }),
      reservedMcpName: () => false,
      personConnections: { add: (principalId: string, name: string, server: { url: string }) => added.push({ principalId, name, url: server.url }) },
    },
  };
}

const add = (h: ReturnType<typeof host>["h"]) => createAddPersonalMcpServer(() => h);

describe("addPersonalMcpServer on the person's own tailnet", () => {
  it("saves the tailnet address of a person whose network is connected", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const { h, added } = host(dir);
    await add(h)("pr_ada", { name: "lab", url: TAILNET_URL });
    expect(added).toEqual([{ principalId: "pr_ada", name: "lab", url: TAILNET_URL }]);
  });

  it("refuses the same address for another person on the same server", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const { h, added } = host(dir);
    await expect(add(h)("pr_nimbus", { name: "lab", url: TAILNET_URL })).rejects.toMatchObject({ code: "tailnet_off", status: 400 });
    expect(added).toEqual([]);
  });

  it("refuses it where no server environment can hold their node", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const { h, added } = host(dir, { environments: false });
    await expect(add(h)("pr_ada", { name: "lab", url: TAILNET_URL })).rejects.toMatchObject({ code: "no_environment", status: 409 });
    expect(added).toEqual([]);
  });

  it("is no rule at all for an https address on the public internet (a literal one, so the check needs no DNS)", async () => {
    const dir = tempDir();
    const { h, added } = host(dir);
    await add(h)("pr_nimbus", { name: "docs", url: PUBLIC_URL });
    expect(added).toEqual([{ principalId: "pr_nimbus", name: "docs", url: PUBLIC_URL }]);
  });

  it("stays a lab door, not a way around their own network", async () => {
    const dir = tempDir();
    process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE = "1";
    const { h, added } = host(dir, { environments: false });
    await add(h)("pr_nimbus", { name: "lab", url: TAILNET_URL });
    expect(added).toEqual([{ principalId: "pr_nimbus", name: "lab", url: TAILNET_URL }]);
  });

  it("still refuses http on a public address", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const { h } = host(dir);
    await expect(add(h)("pr_ada", { name: "plain", url: "http://docs.example.com/mcp" })).rejects.toMatchObject({ code: "https_required" });
  });
});

// The other private path of the same rule: a port on the person's own computer,
// which their own desktop tunnel answers (no server environment, no node).
// Example addresses only.
describe("addPersonalMcpServer on the person's own computer", () => {
  const LOCAL_URL = "http://127.0.0.1:3000/mcp";

  it("saves the port of a person whose computer is connected here", async () => {
    const dir = tempDir();
    const { h, added } = host(dir, { desktopConnected: ["pr_ada"] });
    await add(h)("pr_ada", { name: "lab", url: LOCAL_URL });
    expect(added).toEqual([{ principalId: "pr_ada", name: "lab", url: LOCAL_URL }]);
  });

  it("refuses the same port for a person whose computer is not connected", async () => {
    const dir = tempDir();
    const { h, added } = host(dir, { desktopConnected: ["pr_ada"] });
    await expect(add(h)("pr_nimbus", { name: "lab", url: LOCAL_URL })).rejects.toMatchObject({ code: "computer_off", status: 400 });
    expect(added).toEqual([]);
  });

  // Their option "Route traffic through this computer" governs every
  // connection a bot makes through their computer, this one included: off, the
  // address is refused with the switch to turn, never opened around it. An app
  // from before it could open such a port is told apart too.
  it("says which thing to do when their computer routes no traffic, or runs an app too old", async () => {
    const dir = tempDir();
    const off = host(dir, { desktopConnected: ["pr_ada", "pr_nimbus"], networkOff: ["pr_ada"] });
    await expect(add(off.h)("pr_ada", { name: "lab", url: LOCAL_URL })).rejects.toMatchObject({ code: "computer_network_off", status: 400, message: expect.stringContaining("Route traffic through this computer") });
    // another person's option is not theirs
    await add(off.h)("pr_nimbus", { name: "lab", url: LOCAL_URL });
    expect(off.added.map((entry) => entry.principalId)).toEqual(["pr_nimbus"]);
    const old = host(dir, { desktopConnected: ["pr_ada"], desktopOutdated: ["pr_ada"] });
    await expect(add(old.h)("pr_ada", { name: "lab", url: LOCAL_URL })).rejects.toMatchObject({ code: "computer_outdated", status: 400, message: expect.stringContaining("update Sagax") });
    expect(old.added).toEqual([]);
  });

  it("needs no server environment there: their tunnel carries it, not an environment", async () => {
    const dir = tempDir();
    const { h, added } = host(dir, { environments: false, desktopConnected: ["pr_ada"] });
    await add(h)("pr_ada", { name: "lab", url: "http://localhost:3000/mcp", token: "abc" });
    expect(added.map((entry) => entry.url)).toEqual(["http://localhost:3000/mcp"]);
  });

  it("signs in there with a token, because an OAuth probe would run on this host", async () => {
    const dir = tempDir();
    const { h, added } = host(dir, { desktopConnected: ["pr_ada"] });
    await expect(add(h)("pr_ada", { name: "lab", url: LOCAL_URL, auth: "oauth" })).rejects.toMatchObject({ code: "oauth_on_computer", status: 400 });
    expect(added).toEqual([]);
  });

  it("is no rule at all under the lab flag", async () => {
    const dir = tempDir();
    process.env.SAGAX_PERSONAL_MCP_ALLOW_PRIVATE = "1";
    const { h, added } = host(dir, { environments: false });
    await add(h)("pr_nimbus", { name: "lab", url: LOCAL_URL });
    expect(added).toEqual([{ principalId: "pr_nimbus", name: "lab", url: LOCAL_URL }]);
  });
});
