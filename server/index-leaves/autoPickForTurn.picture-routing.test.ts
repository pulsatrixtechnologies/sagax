import { expect, it, vi } from "vitest";
import { createAutoEnginesFor } from "./autoEnginesFor.ts";
import { createAutoPickForTurn } from "./autoPickForTurn.ts";

function setup(mode?: "fast" | "expert", target = "other", forcedReads = true) {
  const bot = { id: "b", threadId: "t", ownerUserId: "ada", modelSelection: { instanceId: "base", model: "writer", auto: true, mode } };
  const instances = ["base", "other"].map((instanceId) => {
    const id = instanceId === "base" ? "writer" : "reader";
    const options = [{ id, label: id, images: id === "reader" }];
    if (mode && instanceId === target) options.push({ id: "chosen", label: "Chosen", images: forcedReads });
    return { instanceId, enabled: true, driverKind: "acme", adapter: { capabilities: { images: true } }, models: { default: id, options } };
  });
  const ready = { at: 0, ready: true };
  const probeEngines = vi.fn(async () => {});
  const excluded = new Set<string>();
  const refused: { instanceId: string; model: string }[] = [];
  const host = {
    registry: { get: (id: string) => instances.find((item) => item.instanceId === id), instances: () => instances },
    IDENTITY: { kind: "solo" }, engineProbes: new Map([["other", ready]]), ENGINE_PROBE_TTL_MS: 1, probeEngines,
    approvalModeFor: () => "ask", personalProviderInstances: { visible: () => true }, providerInstancesChanging: new Set(),
    policyModelRefusal: () => false, consoleEngineAllowed: (id: string) => !excluded.has(id),
    orgEngineHidden: () => false, orgEngineTurnRefusal: () => false, modelSwitchNeedsAsk: () => false,
    recoveryCapabilityError: () => null, effectiveBotOwner: () => "ada", modelSwitchesFor: () => ({}),
    engineDisplayName: (instance: { instanceId: string }) => instance.instanceId,
    autoPayerKey: () => "ada", autoRefusalsFor: () => refused,
    autoCatalogLookup: (_driver: string, id: string) => id === "chosen" ? undefined : { vision: id === "reader", reasoning: true, costInput: 1, costOutput: 1 },
    autoModeModelsFor: () => mode ? { [mode]: { instanceId: target, model: "chosen" } } : {},
    parsedQuickTask: (text: string) => ({ text }),
  };
  const leaf = createAutoPickForTurn(() => ({ ...host, autoEnginesFor: createAutoEnginesFor(() => host) }));
  const answer = () => leaf.pictures.conversation(bot);
  const turn = () => leaf({ bot, threadId: "t", speaker: { origin: "person" }, role: "orchestration", photos: 1,
    text: 'what is this? <attached-image path="/a.png" name="a.png" />' }).pick.selection;
  return { answer, turn, ready, probeEngines, excluded, refused };
}

it("publishes the reader on another eligible engine using cached readiness only", () => {
  const { answer, turn, ready, probeEngines, excluded, refused } = setup();
  ready.ready = false;
  expect(answer().autoPictures).toBe(false);
  ready.ready = true;
  excluded.add("other");
  expect(answer().autoPictures).toBe(false);
  excluded.clear();
  refused.push({ instanceId: "other", model: "reader" });
  expect(answer().autoPictures).toBe(false);
  refused.pop();
  const published = answer();
  expect(probeEngines).not.toHaveBeenCalled();
  expect(turn()).toMatchObject({ instanceId: "other", model: "reader" });
  expect(published).toEqual({ picturesAccepted: true, autoPictures: true });
});

it.each(["base", "other"])("honors Fast's listed reader outside the catalog on %s", (target) => {
  const { answer, turn, excluded } = setup("fast", target);
  if (target === "base") excluded.add("other");
  expect(turn()).toMatchObject({ instanceId: target, model: "chosen" });
  expect(answer()).toEqual({ picturesAccepted: true, autoPictures: true });
});

it("keeps a text-only Expert choice even when ordinary Auto could read", () => {
  const { answer, turn } = setup("expert", "other", false);
  expect(turn()).toMatchObject({ instanceId: "other", model: "chosen" });
  expect(answer()).toEqual({ picturesAccepted: false, autoPictures: false });
});
