// #5699 review 2, point 7: Settings (PATCH /api/instances/:id) and a provider
// reload released, in their `finally`, the hold the tested-version pass had on
// the same instance: a turn could start while npm was replacing the engine's
// files. Each holder's hold is counted now, and each releases only its own.
import { describe, expect, it, vi } from "vitest";

import type { InstanceConfigMap } from "../contracts.ts";
import { engineLaunches, type AppConfig } from "../config.ts";
import { createReloadProviders } from "../index-leaves/reloadProviders.ts";
import { createInstancesRoutes, type InstancesRouteDeps } from "../routes/instances.ts";
import { engineTestedUpdateDeps, EngineUpdateNotices, type EngineTestedUpdateHost } from "./engine-tested-update-host.ts";
import { HeldInstances } from "./instance-holds.ts";

/** The pass's own hold, as the server wires it. */
function passHold(changing: HeldInstances, instanceIds: string[]): () => void {
  const host = {
    registry: { entries: () => [], cliTarget: () => null, forgetSnapshots: () => {}, get: () => null } as unknown as EngineTestedUpdateHost["registry"],
    pinned: () => false,
    busySelections: () => [],
    providerConfigBusy: () => false,
    providerInstancesChanging: changing,
    updatesInFlight: new Set<string>(),
    env: () => ({}),
    slot: <T,>(_label: string, run: () => Promise<T>) => run(),
    notices: new EngineUpdateNotices(),
  } satisfies EngineTestedUpdateHost;
  return engineTestedUpdateDeps(host).hold!(instanceIds);
}

describe("HeldInstances", () => {
  it("holds an instance while any holder still holds it", () => {
    const held = new HeldInstances();
    held.add("claude").add("claude").add("codex");
    expect(held.has("claude")).toBe(true);
    expect(held.size).toBe(2);
    expect([...held].sort()).toEqual(["claude", "codex"]);
    expect(held.delete("claude")).toBe(true);
    expect(held.has("claude")).toBe(true);
    expect(held.delete("claude")).toBe(true);
    expect(held.has("claude")).toBe(false);
    expect(held.delete("claude")).toBe(false);
    expect(held.size).toBe(1);
  });
});

describe("a Settings write during the tested-version pass", () => {
  it("PATCH /api/instances/:id leaves the instance held by the pass", async () => {
    const changing = new HeldInstances();
    const cfg: AppConfig = { instances: { claude: { driver: "claudeAgent", displayName: "Claude" } } };
    let busy = false;
    const heldWhilePersisting: boolean[] = [];
    const deps = {
      cfg,
      hostedModels: false,
      identityKind: () => "solo",
      callerCan: () => false,
      adminOrDelegate: () => true,
      instancesForViewer: vi.fn(async () => []),
      registry: { knowsDriver: () => true, cliTarget: () => ({ driverKind: "claudeAgent", cli: "claude" }) },
      getProviderConfigBusy: () => busy,
      setProviderConfigBusy: (value: boolean) => { busy = value; },
      providerInstancesChanging: changing,
      persistProviderInstance: vi.fn(async (_id: string, next: AppConfig["instances"]) => {
        heldWhilePersisting.push(changing.has("claude"));
        cfg.instances = next;
      }),
      bots: () => [],
      tasks: () => [],
      threadBusy: () => false,
      botForThread: () => null,
      activeGroupTurnForBot: () => false,
    } as unknown as InstancesRouteDeps;
    const route = createInstancesRoutes(deps);
    // the pass holds the instance: npm is replacing the engine's files
    const release = passHold(changing, ["claude"]);
    const sent: Array<{ status: number }> = [];
    await route({
      req: { headers: { "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" } } as never,
      res: { setHeader: () => {} } as never,
      url: new URL("http://localhost/api/instances/claude"),
      path: "/api/instances/claude",
      method: "PATCH",
      auth: { kind: "loopback", scopes: ["admin"] } as never,
      json: ((_res: unknown, status: number) => { sent.push({ status }); }) as never,
      readBody: (async () => ({ displayName: "Work" })) as never,
    });
    expect(sent[0]!.status).toBe(200);
    expect(heldWhilePersisting).toEqual([true]);
    // Settings released its own hold only: no turn starts yet
    expect(changing.has("claude")).toBe(true);
    release();
    expect(changing.has("claude")).toBe(false);
  });

  it("a provider reload leaves the instance held by the pass", async () => {
    const changing = new HeldInstances();
    let configs: InstanceConfigMap = { claude: { driver: "claudeAgent", displayName: "Claude" } };
    const before = engineLaunches(configs, {});
    configs = { claude: { driver: "claudeAgent", displayName: "Claude", config: { configDir: "/tmp/demo-claude" } } };
    const heldWhileLoading: boolean[] = [];
    const host = {
      providerConfigs: () => configs,
      store: { bots: [] },
      groupSpeakers: new Map(),
      providerFleetReloading: false,
      providerInstancesChanging: changing,
      revokeEngineCapabilities: () => {},
      providerAuthSessions: { clearInstance: () => {} },
      bus: { detach: () => {}, attach: () => {} },
      registry: {
        dispose: async () => {},
        load: async () => { heldWhileLoading.push(changing.has("claude")); },
        get: () => null,
      },
      decorateHostedProvider: undefined,
      drainQueuedSends: () => {},
    };
    const reloadProviders = createReloadProviders(() => host);
    const release = passHold(changing, ["claude"]);
    await reloadProviders(before);
    expect(heldWhileLoading).toEqual([true]);
    expect(changing.has("claude")).toBe(true);
    release();
    expect(changing.size).toBe(0);
  });
});
