// The menu, the composer and the turn share one answer: a row with no
// pictures flag is not a photo model when the catalogue says it cannot
// read pictures. An announced flag wins. A row the catalogue does not
// classify stays unmarked.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATALOG_SAYS,
  ROW_ANSWER,
  ROW_STATES,
  MAIN,
  PHOTO,
  SIBLING,
  caseBot,
  caseCatalog,
  caseEngines,
  expectedConversation,
  expectedMain,
  expectedPhoto,
  pictureCases,
} from "./picture-read.fixtures.ts";
import {
  conversationAcceptsPicture,
  directChatAcceptsPicture,
  engineModelReadsPictures,
  engineOffersPictureModel,
  engineTakesPictures,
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

describe("one question, every combination", () => {
  const cases = pictureCases();

  it("generates every combination of engine, row, catalogue, Auto and photo model", () => {
    expect(cases).toHaveLength(2 * 4 * 3 * 2 * (1 + 2 * 2 * 4 * 3));
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
  });

  it("answers one row as the table written by hand says", () => {
    for (const row of ROW_STATES) for (const says of CATALOG_SAYS) {
      const option = row === "unlisted" ? undefined : { id: "m", ...(row === "silent" ? {} : { images: row === "announced-yes" }) };
      const catalog = () => (says === "unknown" ? undefined : { vision: says === "yes" });
      const engine = { driverKind: "codex", capabilities: { images: true }, models: { options: option ? [option] : [] } };
      expect(engineModelReadsPictures(engine, "m", catalog), `${row}, catalogue ${says}`).toBe(ROW_ANSWER[row][says]);
      // an engine that takes no pictures never reads one, whatever the row says
      expect(engineModelReadsPictures({ ...engine, capabilities: { images: false } }, "m", catalog), `${row}, catalogue ${says}, engine takes none`).toBe(false);
      // a choice that must be offered now needs the row
      expect(engineModelReadsPictures(engine, "m", catalog, "listed"), `${row}, catalogue ${says}, listed`).toBe(row !== "unlisted" && ROW_ANSWER[row][says]);
    }
  });

  it("gives every case the same answer with the catalogue asked, and with its answer stamped on the list", () => {
    for (const c of cases) {
      const engines = caseEngines(c);
      const catalog = caseCatalog(c);
      const bot = caseBot(c);
      const find = (list: typeof engines) => (id: string | undefined) => list.find((engine) => engine.instanceId === id);
      // the server's side: the list as the engines announce it, and the catalogue
      expect(mainModelReadsPictures(find(engines)(MAIN.instanceId), bot.modelSelection, catalog), `own model: ${c.name}`).toBe(expectedMain(c));
      expect(photoChoiceReadsPictures(find(engines)(PHOTO.instanceId), bot.imageModelSelection, catalog), `photo model: ${c.name}`).toBe(expectedPhoto(c));
      expect(conversationAcceptsPicture(find(engines), bot, catalog), `conversation: ${c.name}`).toBe(expectedConversation(c));
      // the app's side: the same list with the catalogue's answer stamped on, and no catalogue
      const stamped = withCatalogPictures(engines, catalog);
      expect(mainModelReadsPictures(find(stamped)(MAIN.instanceId), bot.modelSelection), `own model, stamped: ${c.name}`).toBe(expectedMain(c));
      expect(photoChoiceReadsPictures(find(stamped)(PHOTO.instanceId), bot.imageModelSelection), `photo model, stamped: ${c.name}`).toBe(expectedPhoto(c));
      expect(directChatAcceptsPicture(stamped, bot), `direct chat: ${c.name}`).toBe(expectedConversation(c));
      // the readable sibling keeps each engine that takes pictures in the photo menu, and never changes the answers above
      for (const engine of stamped) expect(engineOffersPictureModel(engine), `menu: ${c.name}`).toBe(engineTakesPictures(engine));
      expect(stamped.every((engine) => engine.models.options.some((option) => option.id === SIBLING && option.images === true))).toBe(true);
    }
  });
});

/** A source file of the tablet app, found under its module's package folder
 * (the folder is read, so its legacy name is not written here). */
function androidSource(module: "app" | "core", tail: string): string {
  let dir = `android/${module}/src/main/kotlin`;
  for (;;) {
    const names = readdirSync(join(root, dir));
    if (names.length !== 1 || !statSync(join(root, dir, names[0]!)).isDirectory()) break;
    dir = `${dir}/${names[0]}`;
  }
  return `${dir.replace(/\/(ui|core)$/, "")}/${tail}`;
}

/** Every place that decides whether a picture can be sent, pasted, dropped,
 * retried, queued, captured, shared, saved as the photo model, picked by a
 * turn, or shown as readable. Each one must go through the shared test. The
 * walk below fails when one of them stops calling it. */
const PICTURE_GATES = [
  // the app: paste, send, drop, the durable queue, retry, a screen capture, the settings row and the photo menu
  { file: "src/lib/failed-send-retry.ts", calls: ["mainModelReadsPictures(", "directChatAcceptsPicture("] },
  { file: "src/lib/screen-capture-to-bot.ts", calls: ["directChatAcceptsPicture("] },
  { file: "src/components/bot-settings/ModelSection.tsx", calls: ["mainModelReadsPictures(", "modelReadsPictures(", "engineOffersPictureModel(", "photoChoiceReadsPictures("] },
  { file: "src/components/Composer.tsx-parts/useComposerSend.ts", calls: ["imageTargetsSupport("] },
  { file: "src/components/Composer.tsx-parts/useComposerDraft.ts", calls: ["imageTargetsSupport("] },
  { file: "src/lib/use-failed-send-keep.ts", calls: ["composerImageTargetsSupport("] },
  // the server: the turn's photo pick, Auto's vision tier, the save, the list it serves, and the answers it publishes
  { file: "server/models/model-auto.ts", calls: ["engineModelReadsPictures(engine, wanted.model, request.catalog, \"listed\")", "modelReadsPictures(candidate, candidate.facts)"] },
  { file: "server/bots/photo-model.ts", calls: ["engineTakesPictures(engine)", "engineModelReadsPictures(engine, model, deps.catalog)"] },
  { file: "server/routes/bots-mutate-patch-build-profile.ts", calls: ["checkedPhotoModel(", "pictureEngineOf(env.registry, instanceId)"] },
  { file: "server/index-leaves/instancesForViewer.ts", calls: ["withCatalogPictures("] },
  { file: "server/models/picture-engines.ts", calls: ["conversationAcceptsPicture(", "mainModelReadsPictures("] },
  { file: "server/index-leaves/publicGroupState.ts", calls: ["roomMemberReadsPictures("] },
  { file: "server/index-leaves/botWireViews.ts", calls: ["picturesAccepted("] },
  { file: "server/index.ts", calls: ["botAcceptsPictures(registry, bot, autoCatalogLookup)"] },
  // the phone and the tablet: a share and a send read the answer the server publishes
  { file: "ios/ShareExtension/ShareViewModel.swift", calls: ["PictureSupport.published(bot:", "PictureSupport.published(room:"] },
  { file: "ios/App/Session.swift", calls: ["PictureSupport.published(bot:", "PictureSupport.published(room:"] },
  { file: androidSource("app", "ui/SharePolicy.kt"), calls: ["PictureSupport.published(bot)", "PictureSupport.published(room, id)"] },
  { file: androidSource("core", "core/Session.kt"), calls: ["PictureSupport.published(chat.bot)", "PictureSupport.published(chat.room, id)"] },
];

/** The only files that may read an engine's pictures flag or the
 * catalogue's vision fact, each with its reason. None of them decides for a
 * model: they announce the flag, carry it, or are the shared test itself. */
const FLAG_READERS: Record<string, string> = {
  "shared/picture-read.ts": "the shared test",
  "server/models/picture-engines.ts": "turns an engine of this server into the shape the shared test reads",
  "server/harness/registry.ts": "announces the engine's flag on the list the app reads",
  "server/index-leaves/autoEnginesFor.ts": "copies the engine's flag onto the list a turn reads",
  "server/drivers/mistral.ts": "reads the provider's own model card to hand a picture over natively",
  "ios/Sources/CompanionCore/Client.swift": "the engine flag an older computer still needs, behind PictureSupport",
  [androidSource("core", "core/Client.kt")]: "the engine flag an older computer still needs, behind PictureSupport",
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "build" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(tsx?|swift|kt)$/.test(name) && !/\.(test|fixtures)\./.test(name) && !/Tests?\.(swift|kt)$/.test(name)) out.push(path);
  }
  return out;
}

describe("picture gates", () => {
  it("walks the list: every place calls the shared test", () => {
    for (const gate of PICTURE_GATES) {
      const source = readFileSync(join(root, gate.file), "utf8");
      for (const call of gate.calls) expect(source, `${gate.file} calls ${call}`).toContain(call);
    }
  });

  it("lets no other file read an engine's pictures flag or the catalogue's vision fact", () => {
    // a property read; not a locale key ("...why.vision") or a package path (x.vision.y)
    const reads = /capabilities\??\.images\b|\.vision\b(?!["'.\w-])/;
    const hits = ["src", "server", "shared", "ios", "android"]
      .flatMap((dir) => sourceFiles(join(root, dir)))
      .filter((file) => reads.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(root.length + 1))
      .toSorted();
    expect(hits).toEqual(Object.keys(FLAG_READERS).toSorted());
  });

  it("lets no phone or tablet file judge a picture from the engine list without the published answer", () => {
    const engineSet = /[cC]apableInstances\.contains\(|\bin (image)?[cC]apableInstances\b/;
    for (const dir of ["ios", "android"]) {
      for (const file of sourceFiles(join(root, dir))) {
        const source = readFileSync(file, "utf8");
        if (engineSet.test(source)) expect(source, `${file.slice(root.length + 1)} reads the published answer first`).toContain("PictureSupport.published(");
      }
    }
  });
});
