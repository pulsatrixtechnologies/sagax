// A photo menu can refuse a model. The bot's own menu, which passes no
// refusal, still lists that model.
import { describe, expect, it } from "vitest";
import { modelReadsPictures, withCatalogPictures } from "../../../shared/picture-read";
import { buildModelPickerSections, type ModelPickerSectionsInput } from "./buildSections";
import type { InstanceInfo } from "@/state/store";

const computer: InstanceInfo = {
  instanceId: "computer",
  displayName: "This computer",
  driverKind: "codex",
  access: "api",
  cliDefault: "computer",
  snapshot: { state: "available", authenticated: true },
  capabilities: { images: true },
  models: {
    default: "acme-vision",
    options: [
      { id: "acme-vision", label: "Acme Vision", images: true },
      { id: "acme-text", label: "Acme Text", images: false },
      { id: "acme-quiet", label: "Acme Quiet" },
    ],
  },
} as InstanceInfo;

function input(acceptModel?: ModelPickerSectionsInput["acceptModel"]): ModelPickerSectionsInput {
  const selection = { instanceId: "computer", model: "acme-vision" };
  const profile = { id: "b", name: "Scout", threadId: "t", modelSelection: selection };
  return {
    orgMode: false,
    accountModels: new Map(),
    selection,
    switches: {},
    autoOn: false,
    follows: undefined,
    selectedVariantLabel: undefined,
    fallback: undefined,
    instances: [computer],
    selectable: [computer],
    viewerLocal: true,
    autoPreview: null,
    autoRecord: null,
    profile: profile as ModelPickerSectionsInput["profile"],
    botModelInstance: undefined,
    botModelName: "",
    health: { orgMode: false, myEngines: null },
    myEngines: null,
    ranOnName: () => "",
    ...(acceptModel ? { acceptModel } : {}),
  };
}

const modelIds = (sections: ReturnType<typeof buildModelPickerSections>["menuSections"]) =>
  sections.flatMap((section) => section.rows).filter((row) => row.kind === "model").map((row) => row.modelId);

describe("a menu that refuses a model", () => {
  it("omits a model known not to read pictures and keeps one the server did not classify", () => {
    const ids = modelIds(buildModelPickerSections(input(modelReadsPictures)).menuSections);
    expect(ids).toContain("acme-vision");
    expect(ids).toContain("acme-quiet");
    expect(ids).not.toContain("acme-text");
  });

  it("omits a silent row once the catalogue has marked it as not reading pictures", () => {
    const [marked] = withCatalogPictures([computer], (_driver, id) => (id === "acme-quiet" ? { vision: false } : undefined));
    const sections = buildModelPickerSections({ ...input(modelReadsPictures), instances: [marked!], selectable: [marked!] }).menuSections;
    const ids = modelIds(sections);
    expect(ids).toContain("acme-vision");
    expect(ids).not.toContain("acme-quiet");
    expect(ids).not.toContain("acme-text");
  });

  it("lists every row when the caller refuses none", () => {
    expect(modelIds(buildModelPickerSections(input()).menuSections)).toEqual(expect.arrayContaining(["acme-vision", "acme-text", "acme-quiet"]));
  });
});
