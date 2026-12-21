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
  caseAppBot,
  caseBot,
  caseCatalog,
  caseEngines,
  expectedAuto,
  expectedAutoUnanswered,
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
  threadConversation,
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

describe("under Auto, with no answer from the server", () => {
  const engine = (rows: Array<{ id: string; images?: boolean; local?: boolean; custom?: boolean; localNetwork?: boolean }>, images = true) =>
    ({ instanceId: "writer", capabilities: { images }, models: { options: rows } });
  const auto = { instanceId: "writer", model: "pen", auto: true as const };

  it("asks the rows this side holds: the engine alone never accepts a picture", () => {
    // written by hand: [rows, the engine takes pictures, expected]
    const table: Array<[Parameters<typeof engine>[0], boolean, boolean]> = [
      [[{ id: "pen", images: false }], true, false],
      [[{ id: "pen", images: false }, { id: "eye", images: true }], true, true],
      [[{ id: "pen", images: false }, { id: "eye" }], true, true],
      [[{ id: "pen", images: false }, { id: "eye", images: true }], false, false],
      // rows Auto never picks by itself do not count (D-20261119-027)
      [[{ id: "pen", images: false }, { id: "desk-eye", images: true, local: true }], true, false],
      [[{ id: "pen", images: false }, { id: "typed-eye", images: true, custom: true }], true, false],
      [[{ id: "pen", images: false }, { id: "lan-eye", images: true, localNetwork: true }], true, false],
      [[], true, false],
    ];
    for (const [rows, images, expected] of table) expect(mainModelReadsPictures(engine(rows, images), auto), JSON.stringify([rows, images])).toBe(expected);
    expect(mainModelReadsPictures(undefined, auto)).toBe(false);
  });
});

describe("the conversation a thread runs", () => {
  const bot = {
    modelSelection: { instanceId: "writer", model: "pen" },
    imageModelSelection: { instanceId: "lens", model: "lens-eye" },
    autoPictures: true,
    tasks: [
      { threadId: "main" },
      { threadId: "side", modelSelection: { instanceId: "writer", model: "eye" } },
      { threadId: "auto", modelSelection: { instanceId: "writer", model: "pen", auto: true as const }, autoPictures: false },
    ],
  };

  it("is the thread's own model and its own Auto answer, with the bot's photo model", () => {
    expect(threadConversation(bot, "side")).toMatchObject({ modelSelection: { instanceId: "writer", model: "eye" }, imageModelSelection: bot.imageModelSelection });
    expect(threadConversation(bot, "side").autoPictures).toBeUndefined();
    expect(threadConversation(bot, "auto")).toMatchObject({ modelSelection: { auto: true }, autoPictures: false });
    // a thread with no model of its own runs on the bot's
    expect(threadConversation(bot, "main").modelSelection).toEqual(bot.modelSelection);
    // a thread the bot does not list, or none: the bot itself
    expect(threadConversation(bot, "gone")).toBe(bot);
    expect(threadConversation(bot, undefined)).toBe(bot);
  });

  it("decides a picture on that thread's model, both ways", () => {
    const engines = [{ instanceId: "writer", capabilities: { images: true }, snapshot: { state: "available" }, models: { options: [{ id: "pen", images: false }, { id: "eye", images: true }] } }];
    const textBot = { modelSelection: { instanceId: "writer", model: "pen" }, tasks: [{ threadId: "side", modelSelection: { instanceId: "writer", model: "eye" } }] };
    expect(directChatAcceptsPicture(engines, threadConversation(textBot, undefined))).toBe(false);
    expect(directChatAcceptsPicture(engines, threadConversation(textBot, "side"))).toBe(true);
    const visionBot = { modelSelection: { instanceId: "writer", model: "eye" }, tasks: [{ threadId: "side", modelSelection: { instanceId: "writer", model: "pen" } }] };
    expect(directChatAcceptsPicture(engines, threadConversation(visionBot, undefined))).toBe(true);
    expect(directChatAcceptsPicture(engines, threadConversation(visionBot, "side"))).toBe(false);
  });
});

const root = join(import.meta.dirname, "..");

describe("one question, every combination", () => {
  const cases = pictureCases();

  it("generates every combination of engine, row, catalogue, Auto and photo model", () => {
    expect(cases).toHaveLength(2 * 4 * 3 * 3 * (1 + 2 * 2 * 4 * 3));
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
      // Under Auto the server's own chain answers (server/models/picture-places.test.ts
      // checks that it computes expectedAuto on these same cases). Here it is given.
      const auto = c.main.auto ? expectedAuto(c) : undefined;
      // the server's side: the list as the engines announce it, and the catalogue
      expect(mainModelReadsPictures(find(engines)(MAIN.instanceId), bot.modelSelection, catalog, auto), `own model: ${c.name}`).toBe(expectedMain(c));
      expect(photoChoiceReadsPictures(find(engines)(PHOTO.instanceId), bot.imageModelSelection, catalog), `photo model: ${c.name}`).toBe(expectedPhoto(c));
      expect(conversationAcceptsPicture(find(engines), bot, catalog, auto), `conversation: ${c.name}`).toBe(expectedConversation(c));
      // the app's side: the same list with the catalogue's answer stamped on, no catalogue, and the server's Auto answer on the bot
      const stamped = withCatalogPictures(engines, catalog);
      const appBot = caseAppBot(c);
      expect(mainModelReadsPictures(find(stamped)(MAIN.instanceId), appBot.modelSelection, undefined, appBot.autoPictures), `own model, stamped: ${c.name}`).toBe(expectedMain(c));
      expect(photoChoiceReadsPictures(find(stamped)(PHOTO.instanceId), appBot.imageModelSelection), `photo model, stamped: ${c.name}`).toBe(expectedPhoto(c));
      expect(directChatAcceptsPicture(stamped, appBot), `direct chat: ${c.name}`).toBe(expectedConversation(c));
      if (c.main.auto) {
        // the server's answer is the answer, whatever the rows on this side would say
        for (const given of [true, false]) expect(mainModelReadsPictures(find(stamped)(MAIN.instanceId), bot.modelSelection, undefined, given), `Auto, answer ${given}: ${c.name}`).toBe(given);
        // with no answer (an older server) the rows this side holds decide, never the engine alone
        expect(mainModelReadsPictures(find(stamped)(MAIN.instanceId), bot.modelSelection), `Auto, no answer: ${c.name}`).toBe(expectedAutoUnanswered(c));
        expect(directChatAcceptsPicture(stamped, bot), `Auto, no answer, direct chat: ${c.name}`).toBe(expectedAutoUnanswered(c) || expectedPhoto(c));
      }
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
  { file: "src/lib/screen-capture-to-bot.ts", calls: ["directChatAcceptsPicture(input.instances, threadConversation(bot, threadId))"] },
  // each of them judges the conversation of the thread it writes to, never the bot's default
  { file: "src/state/store/model.ts", calls: ["const conversation = threadConversation(bot, threadId);", "autoPictures: conversation.autoPictures,"] },
  { file: "src/components/Composer.tsx-parts/useComposerSession.ts", calls: ["const bot = profile ? currentTaskBot(profile) : undefined;", "composerImageTargetsSupport(instances, bot,"] },
  { file: "src/components/bot-settings/ModelSection.tsx", calls: ["mainModelReadsPictures(", "modelReadsPictures(", "engineOffersPictureModel(", "photoChoiceReadsPictures("] },
  { file: "src/components/Composer.tsx-parts/useComposerSend.ts", calls: ["imageTargetsSupport("] },
  { file: "src/components/Composer.tsx-parts/useComposerDraft.ts", calls: ["imageTargetsSupport("] },
  { file: "src/lib/use-failed-send-keep.ts", calls: ["composerImageTargetsSupport(", "profile && currentTaskBot(profile, threadId),"] },
  { file: "src/hooks/use-screen-capture-to-bot.ts", calls: ["opensTo: (candidate) => botOpensTo(candidate as Bot, threads)", "const { draftId } = target;"] },
  // the server: the turn's photo pick, Auto's vision tier, the save, the list it serves, and the answers it publishes
  { file: "server/models/model-auto.ts", calls: ["engineModelReadsPictures(engine, wanted.model, request.catalog, \"listed\")", "modelReadsPictures(candidate, candidate.facts)",
    // a message that carries pictures: every tier it falls back to, the bot's own model at the end, and the answer published under Auto
    "if (pictures) pool = pool.filter((candidate) => engineModelReadsPictures(engine, candidate.id, catalog));", "engineModelReadsPictures(own, baseEntry.model, request.catalog)",
    "return pickTier(request, \"vision\", \"orchestration\", \"vision\", true).noPictureReader !== true;", "pickTier(request, \"vision\", role, \"vision\", true).chain"] },
  { file: "server/bots/photo-model.ts", calls: ["engineTakesPictures(engine)", "engineModelReadsPictures(engine, model, deps.catalog)"] },
  { file: "server/routes/bots-mutate-patch-build-profile.ts", calls: ["checkedPhotoModel(", "env.autoPickForTurn.pictures.engine(instanceId,"] },
  { file: "server/index-leaves/instancesForViewer.ts", calls: ["withCatalogPictures("] },
  { file: "server/models/picture-engines.ts", calls: ["conversationAcceptsPicture((instanceId) => ownerPictureEngine(source, instanceId, owner, needed(instanceId)),", "mainModelReadsPictures(ownerPictureEngine(source, selection.instanceId, owner, ["] },
  { file: "server/index-leaves/publicGroupState.ts", calls: ["host.autoPickForTurn.pictures.member("] },
  { file: "server/index-leaves/botWireViews.ts", calls: ["picturesAccepted("] },
  { file: "server/index.ts", calls: ["picturesAccepted: (bot) => autoPickForTurn.pictures.conversation(bot),"] },
  // the host's one entry for the server's answers: the owner's model list, and the turn's own rows under Auto
  { file: "server/index-leaves/autoPickForTurn.ts", calls: [
    "ownerPictureEngine(pictureSource(getHost()), instanceId, person)", "botPictureAnswers(pictureSource(getHost(), ownerList), bot)", "roomMemberReadsPictures(pictureSource(getHost(), ownerList), bot)",
    "(engine, person) => host.instanceModelsForViewer(engine, person)", "ownerModels: (engine, person) => ownerList(engine, person)",
    // D-20261206-089: checking only the base engine missed readers on other engines.
    // Follow the cached turn pool to autoRows below and check the forced model before Auto.
    'modeEnginesNow(host, bot, { origin: "person" }, false, true)',
    "turnRequests(host, bot, engines, modeEngines, refused)",
    "const picked = forcedPick(modeRequest);", "if (!picked) return autoReadsPictures(request);",
    "return engineModelReadsPictures(modeEngines.find((engine) => engine.instanceId === instanceId), model, request.catalog)",
    "engines: withOwnerPhotoRow(host, bot, engines), photos: bot.imageModelSelection }, worker",
    "engines: withOwnerPhotoRow(host, bot, engines), catalog: host.autoCatalogLookup",
  ] },
  { file: "server/index-leaves/modeEnginesNow.ts", calls: ["host.autoEnginesFor?.(bot, speaker, guestConfined, undefined, false, cachedOnly)"] },
  { file: "server/index-leaves/autoEnginesFor.ts", calls: ["const options = autoRows(host, instance, switches);", "const unranked = autoUnranked(host, instance, switches);"] },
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
  "server/index-leaves/summary-tasks.ts": "carries the engine's flag to the follow-up filter, which drops a line asking for a picture when the engine says false",
  "server/turns/group-member-turn-launch-dispatch.ts": "carries the engine's flag to the follow-up filter, which drops a line asking for a picture when the engine says false",
  "server/turns/start-turn-prompt.ts": "carries the engine's flag to the follow-up filter, which drops a line asking for a picture when the engine says false",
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
      // the list is written with "/"; Windows joins with "\\"
      .map((file) => file.slice(root.length + 1).replaceAll("\\", "/"))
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
