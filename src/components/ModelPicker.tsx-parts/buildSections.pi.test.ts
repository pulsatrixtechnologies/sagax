// #2963: pi's Perspicax model servers (px-org-*, px-own-*) are offered in the
// chat bar menu, on an organization server and when pi itself is signed out.
import { describe, expect, it } from "vitest";
import { buildModelPickerSections, type ModelPickerSectionsInput } from "./buildSections";
import { modelUsable } from "@/lib/model-health";
import type { InstanceInfo } from "@/state/store";

const pi = (authenticated: boolean): InstanceInfo => ({
  instanceId: "pi",
  displayName: "pi",
  driverKind: "piAgent",
  access: "custom",
  cliDefault: "pi",
  snapshot: { state: "available", authenticated },
  models: {
    default: "px-org-lab/demo-wide-chat",
    options: [
      { id: "px-org-lab/demo-wide-chat", label: "Demo Wide Chat", custom: true, provider: "px-org-lab", server: "Demo workshop" },
      { id: "px-own-demo/demo-long-chat", label: "Demo Wide Chat", custom: true, provider: "px-own-demo", server: "Demo studio" },
      { id: "typed-here", label: "Typed here", custom: true },
    ],
  },
  capabilities: { effortLevels: ["low", "medium", "high"] },
} as InstanceInfo);

function input(instance: InstanceInfo, orgMode: boolean): ModelPickerSectionsInput {
  const bot = { id: "b", name: "Scout", threadId: "t", modelSelection: { instanceId: "other", model: "x" } };
  return {
    orgMode,
    accountModels: new Map(),
    selection: bot.modelSelection,
    switches: {},
    autoOn: false,
    follows: undefined,
    selectedVariantLabel: undefined,
    fallback: undefined,
    instances: [instance],
    selectable: [instance],
    viewerLocal: false,
    autoPreview: null,
    autoRecord: null,
    profile: bot as ModelPickerSectionsInput["profile"],
    botModelInstance: undefined,
    botModelName: "",
    health: { orgMode, myEngines: null },
    myEngines: null,
    ranOnName: () => "",
  };
}

describe("pi model servers in the picker (#2963)", () => {
  it("offers px-org and px-own models on an organization server, each server a provider under its name (#4329)", () => {
    const { menuSections } = buildModelPickerSections(input(pi(true), true));
    const servers = menuSections.filter((candidate) => candidate.key.startsWith("server:"));
    expect(servers.map((section) => [section.key, section.label, section.rows.map((row) => row.modelId)])).toEqual([
      ["server:px-own-demo", "Demo studio", ["px-own-demo/demo-long-chat"]],
      ["server:px-org-lab", "Demo workshop", ["px-org-lab/demo-wide-chat"]],
    ]);
    expect(JSON.stringify(menuSections)).not.toContain('"label":"px-org-lab');
  });

  it("offers them when pi has no sign-in of its own (solo)", () => {
    const { menuSections } = buildModelPickerSections(input(pi(false), false));
    const ids = menuSections.flatMap((section) => section.rows).map((row) => row.modelId);
    expect(ids).toContain("px-own-demo/demo-long-chat");
    expect(ids).not.toContain("typed-here");
  });

  it("counts them usable, a typed custom model still not on an organization server", () => {
    const health = { orgMode: true, myEngines: null };
    expect(modelUsable(pi(true), "px-org-lab/demo-wide-chat", health)).toBe(true);
    expect(modelUsable(pi(true), "typed-here", health)).toBe(false);
  });
});
