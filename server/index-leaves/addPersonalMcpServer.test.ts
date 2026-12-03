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

function host(dataDir: string, options: { environments?: boolean } = {}) {
  const added: Array<{ principalId: string; name: string; url: string }> = [];
  return {
    added,
    h: {
      PersonConnectionsError,
      cfg: { mcpServers: {} },
      IDENTITY: { kind: "perspicax" },
      DATA_DIR: dataDir,
      ...(options.environments === false ? {} : { userSandbox: {} }),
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
