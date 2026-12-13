// The menu, the composer and the turn share one answer: a row with no
// pictures flag is not a photo model when the catalogue says it cannot
// read pictures. An announced flag wins. A row the catalogue does not
// classify stays unmarked.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  directChatAcceptsPicture,
  engineOffersPictureModel,
  mainModelReadsPictures,
  modelReadsPictures,
  photoChoiceReadsPictures,
  withCatalogPictures,
} from "./picture-read.ts";

const catalog = (_driver: string, id: string) => {
  if (id === "nimbus-eye") return { vision: false as const };
  if (id === "nimbus-large") return { vision: true as const };
  return undefined;
};

describe("the catalogue's picture answer", () => {
  it("marks a silent row the catalogue says cannot read pictures, and leaves an announced flag", () => {
    const source = {
      driverKind: "codex",
      models: {
        options: [
          { id: "nimbus-eye", label: "Nimbus Eye" },
          { id: "nimbus-large", label: "Nimbus Large" },
          { id: "acme-quiet", label: "Acme Quiet" },
          { id: "announced", label: "Announced", images: true },
          { id: "blind", label: "Blind", images: false },
        ],
      },
    };
    const [engine] = withCatalogPictures([source], catalog);
    const row = (id: string) => engine!.models!.options!.find((option) => option.id === id)!;
    expect(row("nimbus-eye").images).toBe(false);
    expect(row("nimbus-large").images).toBeUndefined();
    expect(row("acme-quiet").images).toBeUndefined();
    expect(row("announced").images).toBe(true);
    expect(row("blind").images).toBe(false);
    expect(source.models.options[0]!.images).toBeUndefined();
    expect(modelReadsPictures(row("nimbus-eye"), catalog("codex", "nimbus-eye"))).toBe(false);
    expect(modelReadsPictures({ images: true }, { vision: false })).toBe(true);
    expect(modelReadsPictures({ id: "acme-quiet" })).toBe(true);
    expect(modelReadsPictures(undefined, { vision: true })).toBe(false);
  });
});

const mixed = {
  instanceId: "writer",
  capabilities: { images: true },
  snapshot: { state: "available" as const },
  models: { options: [{ id: "nimbus-large", images: false }, { id: "nimbus-eye", images: true }] },
};

describe("the pinned row on a mixed catalogue", () => {
  it("refuses a row known not to read pictures, and keeps Auto and a sibling that does", () => {
    expect(mainModelReadsPictures(mixed, { instanceId: "writer", model: "nimbus-large" })).toBe(false);
    expect(mainModelReadsPictures(mixed, { instanceId: "writer", model: "nimbus-eye" })).toBe(true);
    expect(mainModelReadsPictures(mixed, { instanceId: "writer", model: "nimbus-large", auto: true })).toBe(true);
    expect(mainModelReadsPictures({ ...mixed, capabilities: { images: false } }, { model: "nimbus-eye", auto: true })).toBe(false);
    expect(engineOffersPictureModel(mixed)).toBe(true);
    expect(engineOffersPictureModel({ ...mixed, models: { options: [{ id: "pen", images: false }] } })).toBe(false);
    expect(photoChoiceReadsPictures({ ...mixed, instanceId: "lens", snapshot: { state: "unavailable" } }, { instanceId: "lens", model: "nimbus-eye" })).toBe(false);
    expect(photoChoiceReadsPictures(mixed, { instanceId: "writer", model: "nimbus-eye" })).toBe(true);
  });

  it("does not let the engine alone accept a direct chat when the pinned row cannot read", () => {
    const offline = { ...mixed, instanceId: "lens", snapshot: { state: "unavailable" } };
    const pinned = {
      modelSelection: { instanceId: "writer", model: "nimbus-large" },
      imageModelSelection: { instanceId: "lens", model: "nimbus-eye" },
    };
    expect(directChatAcceptsPicture([mixed, offline], pinned)).toBe(false);
    expect(directChatAcceptsPicture([mixed, offline], { ...pinned, modelSelection: { ...pinned.modelSelection, auto: true } })).toBe(true);
    expect(directChatAcceptsPicture([], { modelSelection: { instanceId: "writer", model: "nimbus-large" } })).toBe(true);
  });
});

const root = join(import.meta.dirname, "..");

/** Places that decide whether a picture can be sent, pasted, retried, queued,
 * or shown as readable. The test walks this list. */
const PICTURE_GATES = [
  { file: "src/lib/failed-send-retry.ts", calls: ["mainModelReadsPictures", "directChatAcceptsPicture"] },
  { file: "src/lib/screen-capture-to-bot.ts", calls: ["directChatAcceptsPicture"] },
  { file: "src/components/bot-settings/ModelSection.tsx", calls: ["mainModelReadsPictures", "modelReadsPictures", "engineOffersPictureModel"] },
  { file: "src/components/Composer.tsx-parts/useComposerSend.ts", calls: ["imageTargetsSupport"] },
  { file: "src/components/Composer.tsx-parts/useComposerDraft.ts", calls: ["imageTargetsSupport"] },
  { file: "src/lib/use-failed-send-keep.ts", calls: ["composerImageTargetsSupport"] },
  { file: "server/models/model-auto.ts", calls: ["modelReadsPictures"] },
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !name.includes(".test.")) out.push(path);
  }
  return out;
}

describe("picture gates", () => {
  it("walks the list, and no client file reads an engine images flag on its own", () => {
    for (const gate of PICTURE_GATES) {
      const source = readFileSync(join(root, gate.file), "utf8");
      for (const call of gate.calls) expect(source, `${gate.file} calls ${call}`).toContain(call);
    }
    const hits = sourceFiles(join(root, "src")).filter((file) => /capabilities\??\.images/.test(readFileSync(file, "utf8")));
    expect(hits).toEqual([]);
  });
});
