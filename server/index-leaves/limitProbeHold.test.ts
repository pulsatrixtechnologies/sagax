// A weekly limit used to block a routine while the second account's sign-in
// probe was still in flight: the routine reads that cache without waiting,
// and an account with no ready probe is left out as offline. A chat backup
// waits for the same read. The failed routine turn is held until it finishes.
import { describe, expect, it } from "vitest";

import { createAutoEnginesFor } from "./autoEnginesFor.ts";
import { createProbeEngines } from "./probeEngines.ts";
import { engineProbesNeedRead, holdRoutineTurnForProbes } from "./limitProbeHold.ts";

const failed = { type: "turn.completed" as const, ok: false, threadId: "run-1" };

describe("engineProbesNeedRead", () => {
  const fresh = [{ at: 1_000 }];
  it("is true for an empty or stale solo cache, and false once the cache is fresh", () => {
    expect(engineProbesNeedRead("solo", { size: 0, values: () => [] }, 60_000, 5_000)).toBe(true);
    expect(engineProbesNeedRead("solo", { size: 1, values: () => fresh }, 60_000, 1_000 + 60_001)).toBe(true);
    expect(engineProbesNeedRead("solo", { size: 1, values: () => fresh }, 60_000, 1_000 + 60_000)).toBe(false);
  });
  it("is false on an organization server, which does not use this cache", () => {
    expect(engineProbesNeedRead("perspicax", { size: 0, values: () => [] }, 60_000, 5_000)).toBe(false);
  });
});

describe("holdRoutineTurnForProbes", () => {
  const deps = (over: Partial<Parameters<typeof holdRoutineTurnForProbes>[1]> = {}) => ({
    isRoutine: () => true,
    needsRead: () => true,
    awaitRead: () => Promise.resolve(),
    maxMs: 11_000,
    ...over,
  });

  it("holds only a failed turn of a running routine whose probe cache is not known yet", () => {
    const held = holdRoutineTurnForProbes(failed, deps());
    expect(held).not.toBeNull();
    expect(held?.maxMs).toBe(11_000);
    expect(holdRoutineTurnForProbes({ ...failed, ok: true }, deps())).toBeNull();
    expect(holdRoutineTurnForProbes({ type: "runtime.error", threadId: "run-1" }, deps())).toBeNull();
    expect(holdRoutineTurnForProbes(failed, deps({ isRoutine: () => false }))).toBeNull();
    expect(holdRoutineTurnForProbes(failed, deps({ needsRead: () => false }))).toBeNull();
  });

  it("resolves to the same event after the probe read, and still does if that read fails", async () => {
    const held = holdRoutineTurnForProbes(failed, deps());
    await expect(held).resolves.toBe(failed);
    const broken = holdRoutineTurnForProbes(failed, deps({ awaitRead: () => Promise.reject(new Error("probe")) }));
    await expect(broken).resolves.toBe(failed);
  });
});

describe("a second account still being probed", () => {
  // The spare is not the bot's own engine, so it is omitted until its probe
  // says it is signed in. The hold is what makes the routine see it.
  it("is omitted until the held turn's probe read finishes, then listed", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const engine = (instanceId: string) => ({
      instanceId,
      driverKind: "claudeAgent",
      enabled: true,
      displayName: instanceId,
      shadow: { driverKind: "claudeAgent" },
      adapter: { capabilities: {} },
      models: { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Sonnet" }] },
      live: {
        instanceId,
        driverKind: "claudeAgent",
        snapshot: async () => {
          await gate;
          return { state: "available", authenticated: true, version: "1.0.0" };
        },
      },
    });
    const engines = [engine("claude"), engine("claude-spare")];
    const host: Record<string, any> = {
      IDENTITY: { kind: "solo" },
      ENGINE_PROBE_TTL_MS: 60_000,
      ENGINE_PROBE_TIMEOUT_MS: 5_000,
      CLI_MISSING: /not found/i,
      engineProbes: new Map(),
      engineProbeFlight: null,
      registry: {
        get: (id: string) => engines.find((candidate) => candidate.instanceId === id),
        instances: () => engines,
        entries: () => engines,
      },
      providerInstancesChanging: new Set<string>(),
      approvalModeFor: () => "auto",
      isLoginDriver: () => false,
      modelSwitchNeedsAsk: () => false,
      resolveEngineAccess: () => ({ ok: true, via: "server" }),
      autoPayerKey: () => "solo",
      personalProviderInstances: { visible: () => true },
      engineDisplayName: (instance: { displayName: string }) => instance.displayName,
      policyModelRefusal: () => undefined,
      consoleEngineAllowed: () => true,
      orgEngineHidden: () => false,
      orgEngineTurnRefusal: () => undefined,
      recoveryCapabilityError: () => undefined,
      modelSwitchesFor: () => ({}),
      effectiveBotOwner: () => "ada",
      autoCatalogLookup: () => true,
      selfCheckedEngine: () => undefined,
      reportBackgroundError: () => undefined,
    };
    host.probeEngines = createProbeEngines(() => host);
    const listed = createAutoEnginesFor(() => host) as (bot: { modelSelection: { instanceId: string; model: string } }, speaker: { origin: string }) => Array<{ instanceId: string }>;
    const ids = () => listed({ modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } }, { origin: "person" }).map((row) => row.instanceId);
    const held = holdRoutineTurnForProbes(failed, {
      isRoutine: () => true,
      needsRead: () => engineProbesNeedRead(host.IDENTITY.kind, host.engineProbes, host.ENGINE_PROBE_TTL_MS),
      awaitRead: () => host.probeEngines(),
      maxMs: host.ENGINE_PROBE_TIMEOUT_MS + 1_000,
    });
    expect(held).not.toBeNull();
    expect(ids()).toEqual(["claude"]);
    release();
    await held;
    expect(ids()).toEqual(["claude", "claude-spare"]);
  });
});
