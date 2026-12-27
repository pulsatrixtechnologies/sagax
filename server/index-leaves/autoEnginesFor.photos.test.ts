// A hand-picked photo model on this computer keeps the pictures flag its
// server announced. A row the server did not classify keeps none.
import { describe, expect, it } from "vitest";

import { createAutoEnginesFor } from "./autoEnginesFor.ts";

describe("auto engines keep what a local row announced", () => {
  it("copies images true and false onto unranked rows, and leaves silence unmarked", () => {
    const instance = {
      instanceId: "computer",
      driverKind: "pi",
      enabled: true,
      displayName: "This computer",
      adapter: { capabilities: { images: true } },
      models: {
        default: "",
        options: [
          { id: "llamaserver::acme-vision", label: "Acme Vision", local: true, custom: true, images: true, effortLevels: ["low", "medium", "high"] },
          { id: "llamaserver::acme-text", label: "Acme Text", local: true, custom: true, images: false, effortLevels: [] },
          { id: "llamaserver::acme-quiet", label: "Acme Quiet", local: true, custom: true },
        ],
      },
    };
    const probes = new Map([["computer", { at: Date.now(), ready: true }]]);
    const host = {
      IDENTITY: { kind: "solo" },
      ENGINE_PROBE_TTL_MS: 60_000,
      engineProbes: probes,
      approvalModeFor: () => "ask",
      registry: { get: () => instance, instances: () => [instance] },
      personalProviderInstances: { visible: () => true },
      providerInstancesChanging: new Set<string>(),
      policyModelRefusal: () => false,
      consoleEngineAllowed: () => true,
      orgEngineHidden: () => false,
      orgEngineTurnRefusal: () => false,
      autoPayerKey: () => "ada",
      modelSwitchesFor: () => ({}),
      effectiveBotOwner: () => "ada",
      engineDisplayName: () => "This computer",
      autoCatalogLookup: () => undefined,
    };
    const engines = createAutoEnginesFor(() => host)({ id: "b1", modelSelection: { instanceId: "computer", model: "llamaserver::acme-vision" } }, { origin: "person" });
    const rows = engines[0].unranked;
    expect(rows.find((row: { id: string }) => row.id === "llamaserver::acme-vision").images).toBe(true);
    expect(rows.find((row: { id: string }) => row.id === "llamaserver::acme-text").images).toBe(false);
    expect(rows.find((row: { id: string }) => row.id === "llamaserver::acme-quiet").images).toBeUndefined();
    // #5658: and its effort levels, which the automatic effort is chosen among
    expect(rows.map((row: { effortLevels?: string[] }) => row.effortLevels)).toEqual([["low", "medium", "high"], [], undefined]);
  });
});
