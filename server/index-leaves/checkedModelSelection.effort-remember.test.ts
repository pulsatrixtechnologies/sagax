// D-20261222-004: a level the engine takes but the model does not is kept in
// the selection, so a model that takes it again finds it active; the turn
// filters it while the model is in use.
import { describe, expect, it } from "vitest";

import { createCheckedModelSelection } from "./checkedModelSelection.ts";
import { effortAcceptedByEngine } from "../../shared/ultracode-effort.ts";

function host() {
  return {
    hostedModels: null,
    IDENTITY: { kind: "solo" },
    personalProviderInstances: { ownerOf: () => undefined },
    orgEngineAllowRefusal: () => null,
    orgEngineHiddenRefusal: () => undefined,
    modelSwitchRefusal: () => null,
    isAutoOptimize: () => true,
    providerInstancesChanging: new Set<string>(),
    registry: { get: () => ({
      instanceId: "nimbus",
      adapter: { capabilities: { effortLevels: ["low", "medium", "high", "xhigh"] } },
      models: { default: "deep", options: [
        { id: "deep", label: "Deep", effortLevels: ["low", "medium", "high", "xhigh"] },
        { id: "light", label: "Light", effortLevels: ["low", "medium"] },
      ] },
    }) },
    effortAcceptedByEngine,
    effortAcceptedByModel: (level: string, option: { effortLevels?: string[] } | undefined, allowed: string[]) =>
      option?.effortLevels ? allowed.includes(level) && option.effortLevels.includes(level) : allowed.includes(level),
  };
}

describe("a chosen level survives a model change (D-20261222-004)", () => {
  const check = createCheckedModelSelection(() => host() as never);

  it("keeps a level the engine takes but the model does not", () => {
    expect(check({ instanceId: "nimbus", model: "light", effort: "xhigh" }, undefined, true, null)).toMatchObject({
      ok: true,
      selection: { instanceId: "nimbus", model: "light", effort: "xhigh" },
    });
  });

  it("still refuses a level the engine does not take", () => {
    expect(check({ instanceId: "nimbus", model: "light", effort: "max" }, undefined, true, null)).toMatchObject({
      ok: false,
      status: 400,
    });
  });
});