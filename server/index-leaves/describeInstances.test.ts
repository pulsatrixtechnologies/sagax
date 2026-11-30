// The engine rows' read: what the tested-version pass says about an engine it
// left broken shows on that engine's row, once, as its reason (#5699).
import { describe, expect, it } from "vitest";

import { EngineUpdateNotices } from "../engines/engine-tested-update-host.ts";
import { createDescribeInstances } from "./describeInstances.ts";

function hostWith(snapshots: Record<string, { state: "available" | "unavailable"; reason?: string }>, notices?: EngineUpdateNotices) {
  return {
    providerConfigs: () => ({ codex: { driver: "codex" }, pi: { driver: "piAgent" } }),
    retryComputerEngineMove: async () => {},
    selectableInstances: (instances: unknown[]) => instances,
    registry: { describe: async () => Object.entries(snapshots).map(([instanceId, snapshot]) => ({ instanceId, driverKind: instanceId, snapshot })) },
    refreshUnsetModelSelections: async () => {},
    selfCheckedEngine: () => null,
    hostedModels: false,
    policyModelRefusal: () => null,
    managedDesktop: { owns: () => false },
    ...(notices ? { engineUpdateNotices: notices } : {}),
  };
}

describe("describeInstances", () => {
  it("shows what the tested-version pass said on the broken engine's row only", async () => {
    const notices = new EngineUpdateNotices();
    notices.record(["codex"], "Sagax updated this engine from 0.159.0 to 0.160.0, the version this release was tested with, but it does not start.");
    const host = hostWith({ codex: { state: "unavailable", reason: "codex exited with code 1" }, pi: { state: "unavailable", reason: "pi: command not found" } }, notices);
    const described = await createDescribeInstances(() => host)() as Array<{ instanceId: string; snapshot: { reason?: string } }>;
    expect(described.find((row) => row.instanceId === "codex")!.snapshot.reason).toContain("Sagax updated this engine from 0.159.0 to 0.160.0");
    expect(described.find((row) => row.instanceId === "pi")!.snapshot.reason).toBe("pi: command not found");
  });

  it("reads the rows as they are when nothing was said", async () => {
    const host = hostWith({ codex: { state: "unavailable", reason: "codex exited with code 1" } });
    const described = await createDescribeInstances(() => host)() as Array<{ snapshot: { reason?: string } }>;
    expect(described[0]!.snapshot.reason).toBe("codex exited with code 1");
  });
});
