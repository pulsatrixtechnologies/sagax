import { describe, expect, it, vi } from "vitest";
import { createComputerWorkspaceStartTurn } from "./start-turn-computer-workspace.ts";
import { createTurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";

function workspaceHost(syncPluginsForTurn: (principal: string, generation: string, botId: string) => Promise<unknown>): StartTurnHost {
  return {
    IDENTITY: { kind: "perspicax" },
    supportsWorkspaceFiles: () => true,
    ensureWorkspace: vi.fn(), ensureTaskWorkspace: () => "/fixture/task",
    beginMemoryTurn: vi.fn(), renderSkillInstructions: () => "", installedPlaybookInstructions: () => "",
    cloudGuestOpened: () => false, inheritedTeamComputer: () => undefined,
    remoteComputerForTurn: () => ({ skipRemote: true }),
    mountUserSandbox: vi.fn(), mountPersonalMcp: vi.fn(), mountPluginMcp: vi.fn(),
    store: { pinTaskCwd: () => "/fixture/task", isConfidentialThread: () => false, taskByThread: () => ({}) },
    syncPluginsForTurn,
    turnTrace: vi.fn(),
    directTurnClaimIsCurrent: () => true, DirectTurnSetupCancelled: class extends Error {},
  } as unknown as StartTurnHost;
}

function workspaceState(driverKind = "grokAgent") {
  const state = createTurnState({ botId: "bot", text: "Run the pass", opts: {}, startTurn: async () => {} });
  Object.assign(state, {
    bot: { id: "bot", modelSelection: { instanceId: "primary-claude" } },
    instance: { driverKind, adapter: { capabilities: {} } },
    threadId: "thread", dispatchClaimId: "backup-turn", plan: { computer: "off" },
    turnPlace: { principal: "person" }, placedText: {}, integrations: {},
  });
  return state;
}

describe("turn plugin preparation", () => {
  // #4456: every turn of a hosted server waited 24 to 283 ms (up to a second)
  // for the plugin copy, then the copy went on beside the turn. M-20261207-063:
  // that copy started the person's server environment for a turn that may
  // never use it; the turn's start no longer copies at all (its first tool
  // call there copies first, routes/internal-environments-handlers.ts).
  it.each(["codex", "grokAgent", "grok", "claudeAgent"])("starts no plugin copy into the person's environment and goes on to dispatch on %s (M-20261207-063)", async (driverKind) => {
    const syncPluginsForTurn = vi.fn(async () => {});
    const startedAt = Date.now();
    await createComputerWorkspaceStartTurn(workspaceHost(syncPluginsForTurn))(workspaceState(driverKind));
    expect(Date.now() - startedAt).toBeLessThan(300);
    expect(syncPluginsForTurn).not.toHaveBeenCalled();
  });

  it("tells the mounts whether the turn is only a warm, which starts nothing in the person's environment (M-20261207-063)", async () => {
    const seen: Array<boolean | undefined> = [];
    const host = workspaceHost(async () => {});
    host.mountPersonalMcp = vi.fn(async (_integrations: unknown, input: { warmOnly?: boolean }) => { seen.push(input.warmOnly); return {}; });
    host.mountPluginMcp = vi.fn(async (_integrations: unknown, input: { warmOnly?: boolean }) => { seen.push(input.warmOnly); return {}; });
    for (const warmOnly of [true, false]) {
      const state = workspaceState();
      Object.assign(state, { warmOnly });
      Object.assign(state.instance.adapter.capabilities, { customMcp: true });
      await createComputerWorkspaceStartTurn(host)(state);
    }
    expect(seen).toEqual([true, true, false, false]);
  });

  it("never starts memory tracking for a setup a Stop already freed (#3300)", async () => {
    class DirectTurnSetupCancelled extends Error {}
    const beginMemoryTurn = vi.fn();
    const ensureWorkspace = vi.fn();
    const host = {
      supportsWorkspaceFiles: () => true, ensureWorkspace, beginMemoryTurn,
      directTurnClaimIsCurrent: () => false, DirectTurnSetupCancelled,
    } as unknown as StartTurnHost;
    const state = createTurnState({ botId: "bot", text: "Run the pass", opts: {}, startTurn: async () => {} });
    Object.assign(state, {
      bot: { id: "bot", modelSelection: { instanceId: "primary-claude" } },
      instance: { driverKind: "claudeAgent", adapter: { capabilities: {} } },
      threadId: "thread", dispatchClaimId: "stopped-turn",
    });
    await expect(createComputerWorkspaceStartTurn(host)(state)).rejects.toBeInstanceOf(DirectTurnSetupCancelled);
    expect(ensureWorkspace).not.toHaveBeenCalled();
    expect(beginMemoryTurn).not.toHaveBeenCalled();
  });

  // #6000: personal and plugin mounts share one warm deadline for the turn.
  it("passes one warm deadline to personal and plugin mounts (#6000)", async () => {
    const deadlines: number[] = [];
    const host = workspaceHost(async () => {});
    host.mountPersonalMcp = vi.fn(async (_integrations: unknown, input: { deadlineAt?: number }) => {
      deadlines.push(input.deadlineAt ?? 0);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {};
    });
    host.mountPluginMcp = vi.fn(async (_integrations: unknown, input: { deadlineAt?: number }) => {
      deadlines.push(input.deadlineAt ?? 0);
      return {};
    });
    const state = workspaceState();
    Object.assign(state.instance.adapter.capabilities, { customMcp: true });
    const before = Date.now();
    await createComputerWorkspaceStartTurn(host)(state);
    expect(deadlines).toHaveLength(2);
    expect(deadlines[0]).toBe(deadlines[1]);
    expect(deadlines[0]).toBeGreaterThan(before);
    expect(host.mountPersonalMcp).toHaveBeenCalled();
    expect(host.mountPluginMcp).toHaveBeenCalled();
  });

  // A personal MCP server on the person's own computer is reached through the
  // egress proxy their computer answers, and only a turn whose Workspace is fixed
  // there gets that proxy: an Auto turn may leave that computer mid-turn and gets
  // none (start-turn-dispatch.ts), so it must not mount such a server either.
  it.each([
    ["fixed on their computer", { target: "user-desktop" }, undefined, true],
    ["Auto, starting on their computer", { target: "user-desktop" }, { auto: true }, false],
    ["in their server environment", { target: "user-sandbox" }, undefined, false],
  ])("a turn %s says whether its network leaves from their computer", async (_label, place, auto, onComputer) => {
    const seen: Array<boolean | undefined> = [];
    const host = workspaceHost(async () => {});
    host.mountPersonalMcp = vi.fn(async (_integrations: unknown, input: { onComputer?: boolean }) => {
      seen.push(input.onComputer);
      return {};
    });
    host.mountPluginMcp = vi.fn(async () => ({}));
    const state = workspaceState();
    Object.assign(state, { turnPlace: { principal: "person", ...place }, ...(auto ? { turnAuto: auto } : {}) });
    Object.assign(state.instance.adapter.capabilities, { customMcp: true });
    await createComputerWorkspaceStartTurn(host)(state);
    expect(seen).toEqual([onComputer]);
  });

  // The person's own servers the address check left out reach the turn's MCP
  // section as one list, each with its reason (customMcpPrompt words it).
  it("carries the servers the address check left out, with their reasons, to the prompt", async () => {
    const host = workspaceHost(async () => {});
    host.mountPersonalMcp = vi.fn(async () => ({ leftOut: [{ name: "lab", reason: "tailnet_off" }] }));
    host.mountPluginMcp = vi.fn(async () => ({}));
    const state = workspaceState();
    Object.assign(state.instance.adapter.capabilities, { customMcp: true });
    await createComputerWorkspaceStartTurn(host)(state);
    expect(state.mcpLeftOut).toEqual([{ name: "lab", reason: "tailnet_off" }]);
  });
});
