// #5930: requireAvailableModel must see the bot owner's pi model servers
// (and computer models), the same list the person sees in the model menu.
import { describe, expect, it } from "vitest";

import { overlayModelServers, modelServerAccess, type PiModelServer } from "../drivers/pi-model-servers.ts";
import { createCheckedModelSelection } from "./checkedModelSelection.ts";
import { createInstanceModelsForViewer } from "./instanceModelsForViewer.ts";

const DEMO_MODEL = "px-own-demo/demo-large";

function demoServers(): PiModelServer[] {
  return modelServerAccess([{
    instanceId: "demo",
    name: "Demo server",
    url: "https://models.example.test/v1",
    protocol: "openai",
    scope: "personal",
    apiKey: "demo",
    models: [{
      id: "demo-large",
      label: "demo-large",
      contextWindow: 32768,
      maxTokens: 8192,
      reasoning: true,
      input: ["text"],
    }],
  }]).servers;
}

function piEngine() {
  return {
    instanceId: "pi",
    driverKind: "piAgent",
    adapter: { capabilities: { effortLevels: [] } },
    models: {
      default: "anthropic/x",
      options: [{ id: "anthropic/x", label: "X" }],
    },
  };
}

function host(kind: "solo" | "perspicax", serversFor: (person: string | null) => PiModelServer[]) {
  const value: Record<string, unknown> = {
    hostedModels: null,
    IDENTITY: { kind },
    personalProviderInstances: { ownerOf: () => undefined },
    orgEngineAllowRefusal: () => null,
    orgEngineHiddenRefusal: () => undefined,
    modelSwitchRefusal: () => null,
    isAutoOptimize: () => true,
    providerInstancesChanging: new Set<string>(),
    registry: { get: (id: string) => (id === "pi" ? piEngine() : undefined) },
    effortAcceptedByEngine: () => true,
    effortAcceptedByModel: () => true,
    overlayModelServers,
    piModelServersSync: serversFor,
    desktopLocalModels: {
      overlay: (instances: unknown[]) => instances,
    },
  };
  value.instanceModelsForViewer = createInstanceModelsForViewer(() => value);
  return value;
}

describe("requireAvailableModel and a person's pi model servers (#5930)", () => {
  it("accepts a model from the owner's Demo server and refuses it for another person", () => {
    const check = createCheckedModelSelection(() => host("perspicax", (person) => (
      person === "pr_alice" ? demoServers() : []
    )));
    const raw = { instanceId: "pi", model: DEMO_MODEL };
    expect(check(raw, undefined, true, "pr_alice", "pr_alice")).toMatchObject({
      ok: true,
      selection: { instanceId: "pi", model: DEMO_MODEL },
    });
    expect(check(raw, undefined, true, "pr_bob", "pr_bob")).toMatchObject({
      ok: false,
      status: 400,
      error: `model "${DEMO_MODEL}" is not offered by instance "pi"`,
    });
  });

  it("still refuses a model nobody's server lists", () => {
    const check = createCheckedModelSelection(() => host("solo", () => demoServers()));
    expect(check({ instanceId: "pi", model: "px-own-demo/missing" }, undefined, true, null)).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("keeps accepting an engine catalog model without any overlay", () => {
    const check = createCheckedModelSelection(() => host("solo", () => []));
    expect(check({ instanceId: "pi", model: "anthropic/x" }, undefined, true, null)).toMatchObject({ ok: true });
  });
});
