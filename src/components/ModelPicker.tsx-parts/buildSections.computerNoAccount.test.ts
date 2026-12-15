// [M-20261215-007] "i have local Ai setup but they arent showing up": on an
// organization server the models of the person's own computer ride on an
// engine able to run them, and the menu dropped every engine the person had
// no account on, those models with it. Such an engine now stays, for the
// computer's models alone; its own cloud models still need the account.
import { describe, expect, it } from "vitest";
import { buildModelPickerSections, type ModelPickerSectionsInput } from "./buildSections";
import { pickerEngines } from "./pickerEngines";
import type { MyEngine } from "@/lib/perspicax-org";
import type { InstanceInfo } from "@/state/store";

const DESK = "deskabc123::demo-local-35b";

const engine = (instanceId: string, driverKind: string, cloud: string, desk = true): InstanceInfo => ({
  instanceId, displayName: instanceId, driverKind, access: "subscription",
  snapshot: { state: "available", authenticated: false },
  capabilities: { withholdsHostTools: true },
  models: {
    default: cloud,
    options: [
      { id: cloud, label: `${instanceId} cloud` },
      ...(desk ? [{ id: DESK, label: "Demo Local 35B", custom: true, local: true }] : []),
    ],
  },
} as InstanceInfo);

const grok = engine("grok", "grokAgent", "grok-demo");
const compat = engine("compat-demo", "openai-compat", "compat-demo-model", false);
const connected = engine("router", "openai-compat", "router-model", false);

const mine = (instanceId: string, signedIn: boolean, extra: Partial<MyEngine> = {}) => ({
  instanceId, driver: "x", displayName: instanceId, installed: true,
  subscription: { supported: true, signedIn }, myKey: false, orgKey: false,
  myTurns: signedIn ? "subscription" : "none", ...extra,
}) as unknown as MyEngine;

function input(instances: InstanceInfo[], myEngines: MyEngine[]): ModelPickerSectionsInput {
  const selection = { instanceId: "router", model: "router-model" };
  const bot = { id: "b", name: "Scout", threadId: "t", modelSelection: selection };
  return {
    orgMode: true, accountModels: new Map(), selection, switches: {}, autoOn: false, follows: undefined,
    selectedVariantLabel: undefined, fallback: undefined, instances, selectable: instances, viewerLocal: true,
    autoPreview: null, autoRecord: null, profile: bot as ModelPickerSectionsInput["profile"],
    botModelInstance: undefined, botModelName: "", health: { orgMode: true, myEngines }, myEngines, ranOnName: () => "",
  };
}

const sectionOf = (sections: ReturnType<typeof buildModelPickerSections>["menuSections"], key: string) => sections.find((section) => section.key === key);

describe("the person's computer models on an engine they have no account on [M-20261215-007]", () => {
  it("show under This computer and can be picked; the engine's cloud models stay out", () => {
    const myEngines = [mine("router", true), mine("grok", false)];
    const { menuSections } = buildModelPickerSections(input([connected, grok], myEngines));
    const computer = sectionOf(menuSections, "computer");
    expect(computer?.label).toBe("This computer");
    expect(computer?.note).toBeUndefined();
    expect(computer?.rows.map((row) => [row.instanceId, row.modelId, row.unavailable])).toEqual([["grok", DESK, undefined]]);
    const ids = menuSections.flatMap((section) => section.rows).map((row) => row.modelId);
    expect(ids).not.toContain("grok-demo");
    // an engine that cannot run them, or carries none, stays out as before
    const none = buildModelPickerSections(input([connected, compat, engine("grok", "grokAgent", "grok-demo", false)],
      [mine("router", true), mine("compat-demo", false), mine("grok", false)])).menuSections;
    expect(sectionOf(none, "computer")).toBeUndefined();
    expect(none.flatMap((section) => section.rows).map((row) => row.instanceId)).not.toContain("grok");
  });
});

describe("the engines the menu offers on an organization server [M-20261215-007]", () => {
  const offer = (mineList: MyEngine[], extra: { allowedEngines?: string[]; hiddenEngines?: string[] } = {}) => ({
    organization: true, allowedEngines: extra.allowedEngines ?? null, hiddenEngines: extra.hiddenEngines ?? null, mine: mineList,
  });
  // the organization pays for the engine and did not give it to this person
  const notGiven = [mine("grok", false, { orgKeyNotGiven: true } as Partial<MyEngine>)];
  const health = { orgMode: true, myEngines: notGiven };
  const pick = (configured: InstanceInfo[], context: ReturnType<typeof offer>) =>
    pickerEngines({ configured, offer: context, selected: "router", ownEngine: "router", health }).map((instance) => instance.instanceId);

  it("keeps an engine not given to the person while it runs their computer's models; the organization's allowed and hidden engines still apply", () => {
    expect(pick([connected, grok], offer(notGiven))).toEqual(["router", "grok"]);
    expect(pick([connected, engine("grok", "grokAgent", "grok-demo", false)], offer(notGiven))).toEqual(["router"]);
    expect(pick([connected, grok], offer(notGiven, { allowedEngines: ["router"] }))).toEqual(["router"]);
    expect(pick([connected, grok], offer(notGiven, { hiddenEngines: ["grok"] }))).toEqual(["router"]);
  });
});
