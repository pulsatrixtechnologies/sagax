// The engine rows' read: what the tested-version pass says about an engine it
// left broken shows on that engine's row, once, as its reason (#5699).
import { describe, expect, it } from "vitest";

import { EngineUpdateNotices } from "../engines/engine-tested-update-host.ts";
import { createDescribeInstances } from "./describeInstances.ts";

function hostWith(snapshots: Record<string, { state: "available" | "unavailable"; reason?: string }>, notices?: EngineUpdateNotices, languages: Record<string, string> = {}) {
  return {
    // the reader's saved language, the server's (English here) without one
    languageOfPerson: (person: string | null) => (person && languages[person]) || "en",
    providerConfigs: () => ({ codex: { driver: "codex" }, pi: { driver: "piAgent" } }),
    retryComputerEngineMove: async () => {},
    selectableInstances: (instances: unknown[]) => instances,
    registry: { describe: async () => Object.entries(snapshots).map(([instanceId, snapshot]) => ({ instanceId, driverKind: instanceId, snapshot })) },
    refreshUnsetModelSelections: async () => {},
    selfCheckedEngine: () => null,
    hostedModels: false,
    policyModelRefusal: () => null,
    managedDesktop: { owns: () => false },
    // the server's one pass (createEngineTestedUpdates) and what it said
    ...(notices ? { engineTestedUpdates: { notices } } : {}),
  };
}

describe("describeInstances", () => {
  it("shows what the tested-version pass said on the broken engine's row only, in the reader's language", async () => {
    const notices = new EngineUpdateNotices();
    notices.record(["codex"], { from: "0.159.0", to: "0.160.0", failure: "notStarting", detail: "Error: Missing optional dependency.", reason: "npm could not install @openai/codex on this server." });
    const host = hostWith({ codex: { state: "unavailable", reason: "codex exited with code 1" }, pi: { state: "unavailable", reason: "pi: command not found" } }, notices, { lea: "fr-CA" });
    const described = await createDescribeInstances(() => host)() as Array<{ instanceId: string; snapshot: { reason?: string } }>;
    expect(described.find((row) => row.instanceId === "codex")!.snapshot.reason).toBe(
      "Sagax updated this engine from 0.159.0 to 0.160.0, the version this release was tested with, but it does not start: Error: Missing optional dependency. Putting 0.159.0 back failed too: npm could not install @openai/codex on this server. Install it again here.",
    );
    expect(described.find((row) => row.instanceId === "pi")!.snapshot.reason).toBe("pi: command not found");
    // review 2, point 4: a French reader reads it in French (Québec)
    const forLea = await createDescribeInstances(() => host)("lea") as Array<{ instanceId: string; snapshot: { reason?: string } }>;
    expect(forLea.find((row) => row.instanceId === "codex")!.snapshot.reason).toBe(
      "Sagax a mis ce moteur à jour de 0.159.0 à 0.160.0, la version avec laquelle cette version de Sagax a été testée, mais il ne démarre pas : Error: Missing optional dependency. Le retour à 0.159.0 a aussi échoué : npm could not install @openai/codex on this server. Réinstalle-le ici.",
    );
  });

  it("reads the rows as they are when nothing was said", async () => {
    const host = hostWith({ codex: { state: "unavailable", reason: "codex exited with code 1" } });
    const described = await createDescribeInstances(() => host)() as Array<{ snapshot: { reason?: string } }>;
    expect(described[0]!.snapshot.reason).toBe("codex exited with code 1");
  });
});
