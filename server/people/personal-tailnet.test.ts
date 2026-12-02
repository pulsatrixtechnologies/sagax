// Is this person's Tailscale network up? The answer comes from their own
// sealed store and from nobody else's: never a node shared by the server, and
// no computer woken to answer. Every name here is an example.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AUTH_KEY_PREFIX } from "../../shared/bot-tailscale.ts";
import { BotTailscaleService, TAILNET_SIGHTING_MS, botTailscaleScope } from "../bots/bot-tailscale.ts";
import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import { notePersonalTailnetSighting, personalTailnetConnected } from "./personal-tailnet.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-personal-tailnet-"));
  dirs.push(dir);
  return dir;
}

/** A sandbox whose tailnet answers `connected` (a device, no admin waiting). */
function sandboxOnTailnet(): SandboxTailscaleExec {
  return {
    async exec(input) {
      if (input.argv[1] === "status") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            BackendState: "Running",
            Self: { HostName: "workstation", DNSName: "workstation.example.ts.net", TailscaleIPs: ["100.64.9.9"] },
          }),
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
}

/** A sandbox still waiting for an admin on the tailnet. */
function sandboxPending(): SandboxTailscaleExec {
  return {
    async exec(input) {
      if (input.argv[1] === "status") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({ BackendState: "NeedsMachineAuth", Self: { HostName: "workstation", DNSName: "workstation.example.ts.net", TailscaleIPs: [] } }),
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
}

const connected = (dataDir: string, principalId: string | null) => personalTailnetConnected({ dataDir, organization: true, principalId });

describe("personalTailnetConnected", () => {
  it("is true for the person whose computer is on their tailnet", async () => {
    const dir = tempDir();
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxOnTailnet() });
    const ada = botTailscaleScope(true, "pr_ada")!;
    await seed.setup(ada, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await seed.join(ada, { computerId: "sandbox:pr_ada", keyKind: "ephemeral" });
    expect(connected(dir, "pr_ada")).toBe(true);
  });

  it("is false for another person on the same server, whose own network was never connected", async () => {
    const dir = tempDir();
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxOnTailnet() });
    const ada = botTailscaleScope(true, "pr_ada")!;
    await seed.setup(ada, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await seed.join(ada, { computerId: "sandbox:pr_ada", keyKind: "ephemeral" });
    // Nimbus has their own store: nothing of Ada's network is in it.
    expect(connected(dir, "pr_nimbus")).toBe(false);
    expect(connected(dir, null)).toBe(false);
  });

  it("is false while the tailnet still waits for an admin, and after a leave", async () => {
    const dir = tempDir();
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxPending() });
    const ada = botTailscaleScope(true, "pr_ada")!;
    await seed.setup(ada, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await seed.join(ada, { computerId: "sandbox:pr_ada", keyKind: "ephemeral" });
    expect(connected(dir, "pr_ada")).toBe(false);
    await seed.disconnect(ada);
    expect(connected(dir, "pr_ada")).toBe(false);
  });

  it("is false for a person who stored a key but never joined", async () => {
    const dir = tempDir();
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxOnTailnet() });
    await seed.setup(botTailscaleScope(true, "pr_ada")!, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    expect(connected(dir, "pr_ada")).toBe(false);
  });

  it("is false, never a throw, when there is no store to read", () => {
    notePersonalTailnetSighting({ dataDir: tempDir(), organization: true, principalId: "pr_ada" });
    notePersonalTailnetSighting({ dataDir: "", organization: true, principalId: "pr_ada" });
    expect(connected(tempDir(), "pr_ada")).toBe(false);
    expect(connected("", "pr_ada")).toBe(false);
    expect(personalTailnetConnected({ dataDir: tempDir(), organization: false, principalId: null })).toBe(false);
  });

  // A store is a memory of the last look, not a pulse: the plan (docs/plans/
  // 2026-12-01-personal-mcp-tailnet.md) will not let a node that died read as
  // connected forever, and will not wake a computer to find out.
  it("reads a node nobody has looked at for a day as not there, and a call that answered as there again", async () => {
    const dir = tempDir();
    const lastLook = Date.now() - TAILNET_SIGHTING_MS - 60_000;
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxOnTailnet(), now: () => lastLook });
    const ada = botTailscaleScope(true, "pr_ada")!;
    await seed.setup(ada, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await seed.join(ada, { computerId: "sandbox:pr_ada", keyKind: "ephemeral" });
    expect(connected(dir, "pr_ada")).toBe(false);
    // The route saw a call come back through their node: the mount's answer turns
    // back on, and no computer was asked anything.
    notePersonalTailnetSighting({ dataDir: dir, organization: true, principalId: "pr_ada" });
    expect(connected(dir, "pr_ada")).toBe(true);
    // another person's sighting never renews theirs
    notePersonalTailnetSighting({ dataDir: dir, organization: true, principalId: "pr_nimbus" });
    expect(connected(dir, "pr_nimbus")).toBe(false);
  });

  it("never asks the sandbox, so no computer is woken to answer", async () => {
    const dir = tempDir();
    const asked: string[][] = [];
    const seed = new BotTailscaleService(dir, { sandboxExecFor: async () => sandboxOnTailnet() });
    const ada = botTailscaleScope(true, "pr_ada")!;
    await seed.setup(ada, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
    await seed.join(ada, { computerId: "sandbox:pr_ada", keyKind: "ephemeral" });
    const watcher = new BotTailscaleService(dir, { sandboxExecFor: async () => ({ async exec(input) { asked.push(input.argv); return { exitCode: 0, stdout: "", stderr: "" }; } }) });
    expect(watcher.tailnetState(ada).connected).toBe(true);
    expect(asked).toEqual([]);
  });
});
