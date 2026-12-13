// Every place on the server that decides whether a picture is read gives the
// answer of the one shared test (shared/picture-read.ts), on every generated
// combination of engine, row, catalogue, Auto and photo model
// (shared/picture-read.fixtures.ts): the turn's photo pick, Auto's vision
// tier, the save of a photo model, the answer published for a room member,
// the answer published for a conversation (WireBot.picturesAccepted,
// WireTask.picturesAccepted), and the list the app reads.
//
// The server's answers are asked here through the host's one entry for them
// (autoPickForTurn.pictures, server/index-leaves/autoPickForTurn.ts), on a
// host built from each case, so the wiring is walked too: the owner's model
// list, the turn's own rows under Auto, and the catalogue.
import { describe, expect, it } from "vitest";

import {
  CATALOG_SAYS,
  MAIN,
  PHOTO,
  ROW_ANSWER,
  ROW_STATES,
  caseBot,
  caseCatalog,
  caseEngines,
  expectedAuto,
  expectedConversation,
  expectedMain,
  expectedPhoto,
  pictureCases,
  type PictureCase,
} from "../../shared/picture-read.fixtures.ts";
import { modelKey } from "../../shared/offered-models.ts";
import { directChatAcceptsPicture, engineModelReadsPictures, withCatalogPictures } from "../../shared/picture-read.ts";
import { checkedPhotoModel } from "../bots/photo-model.ts";
import { groupMemberImageSupport } from "../groups/group-member-engines.ts";
import { createAutoPickForTurn } from "../index-leaves/autoPickForTurn.ts";
import { autoRows, autoUnranked } from "../index-leaves/autoEnginesFor.ts";
import { createBotWireViews } from "../index-leaves/botWireViews.ts";
import { Store } from "../store.ts";
import { autoReadsPictures, explainPick, modelForTier, pickOrchestrationModel, pickPhotoModel, type AutoEngine, type CatalogLookup } from "./model-auto.ts";
import { botAcceptsPictures, roomMemberReadsPictures, type PictureRegistry } from "./picture-engines.ts";

type Row = { id: string; label?: string; images?: boolean; custom?: boolean; local?: boolean };
type ListedEngine = { instanceId: string; driverKind: string; displayName: string; snapshot: { state: string }; capabilities: { images: boolean }; models: { default: string; options: Row[] } };

/** The server's registry over a list of engines: adapters that announce the
 * engine's flag, the rows each engine lists, and each engine's last known state. */
function registryOver(engines: readonly ListedEngine[]): PictureRegistry {
  const find = (instanceId: string) => engines.find((engine) => engine.instanceId === instanceId);
  return {
    get: (instanceId) => {
      const engine = find(instanceId);
      return engine ? { instanceId, driverKind: engine.driverKind, models: engine.models, adapter: { capabilities: { images: engine.capabilities.images } } } as never : null;
    },
    knownSnapshot: (instanceId) => find(instanceId)?.snapshot,
  };
}

/** The host a server leaf reads, over a list of engines. `ownRows` is what
 * one person's own list adds to an engine (a model of their computer);
 * `off` is what the owner switched off. The bot's owner is "ada" unless the
 * bot names one. */
function hostOver(engines: readonly ListedEngine[], catalog: CatalogLookup, over: { ownRows?: Record<string, Record<string, Row[]>>; off?: string[]; turn?: AutoEngine[] } = {}) {
  /** How many times an owner's list was read. */
  const reads = { count: 0 };
  const host: Record<string, unknown> = {
    registry: registryOver(engines),
    autoCatalogLookup: catalog,
    effectiveBotOwner: (bot: { ownerUserId?: string | null }) => bot.ownerUserId ?? "Ada",
    modelSwitchesFor: () => ({ mine: over.off ?? [] }),
    // the list one person is authorized to see on an engine: its own rows, then that person's own
    instanceModelsForViewer: (instance: { instanceId: string; models: { default: string; options: Row[] } }, person: string | null) => {
      reads.count += 1;
      return { ...instance.models, options: [...instance.models.options, ...(over.ownRows?.[person ?? ""]?.[instance.instanceId] ?? [])] };
    },
    // what a turn reads
    autoPayerKey: () => "ada",
    autoRefusalsFor: () => [],
    // These matrix cases isolate the base engine. Supply its actual turn rows
    // now that publication asks for the eligible pool, keeping every expectation.
    autoEnginesFor: (bot: { modelSelection: { instanceId: string } }) => over.turn ?? engines
      .filter((engine) => engine.instanceId === bot.modelSelection.instanceId)
      .map((engine) => {
        const switches = { mine: over.off ?? [] };
        return { ...engine, images: engine.capabilities.images, models: { ...engine.models, options: autoRows(host, engine, switches) },
          unranked: autoUnranked(host, engine, switches) };
      }),
    limitFailover: { autoExcluded: () => new Set<string>(), limitedUntil: () => null },
    orgEngineHidden: () => false,
    autoModeModelsFor: () => ({}),
    attachmentsInText: (text: string) => ({ text, attachments: [] }),
    parsedQuickTask: (text: string) => ({ text, attachments: [] }),
    effortAcceptedByEngine: () => true,
    store: { taskByThread: () => undefined },
    autoRecordUsable: () => false,
  };
  const leaf = createAutoPickForTurn(() => host);
  return { host, leaf, reads, pictures: leaf.pictures as {
    engine(instanceId: string, person: string | null): ReturnType<typeof import("./picture-engines.ts").pictureEngineOf>;
    conversation(bot: object): { picturesAccepted: boolean; autoPictures?: boolean };
    member(bot: object | null | undefined): boolean | undefined;
  } };
}

const hostOf = (c: PictureCase) => hostOver(caseEngines(c), caseCatalog(c) as CatalogLookup);

/** The engines a turn may use: an engine that is down is not among them. */
function turnEngines(c: PictureCase): AutoEngine[] {
  return caseEngines(c)
    .filter((engine) => engine.snapshot.state === "available")
    .map((engine) => ({
      instanceId: engine.instanceId,
      driverKind: engine.driverKind,
      displayName: engine.displayName,
      models: engine.models,
      ...(engine.capabilities.images ? { images: true } : {}),
    }));
}

const cases = pictureCases();

describe("every server place gives the shared answer", () => {
  it("the turn runs the photo model exactly when that model reads pictures", () => {
    for (const c of cases) {
      const bot = caseBot(c);
      const pick = pickPhotoModel({ base: bot.modelSelection, engines: turnEngines(c), catalog: caseCatalog(c) as CatalogLookup, photos: bot.imageModelSelection }, "orchestration");
      expect(pick !== null, c.name).toBe(expectedPhoto(c));
      if (pick) expect(pick.selection).toMatchObject(PHOTO);
    }
  });

  it("a photo model is saved unless its engine takes no pictures or its row is known not to read them", () => {
    for (const c of cases) {
      if (!c.photo) continue;
      const { pictures } = hostOf(c);
      const saved = checkedPhotoModel({ ...PHOTO }, {
        checked: () => ({ ok: true, selection: { ...PHOTO } }),
        engine: (instanceId) => pictures.engine(instanceId, "ada"),
        catalog: caseCatalog(c),
        main: caseBot(c).modelSelection,
      });
      // A save does not need the engine up or the row listed now: the turn checks that.
      expect(saved.ok, c.name).toBe(c.photo.takes && ROW_ANSWER[c.photo.row][c.photo.catalog]);
    }
  });

  it("a room member answers with its own model, never with its photo model", () => {
    for (const c of cases) {
      const reads = hostOf(c).pictures.member(caseBot(c));
      expect(reads, c.name).toBe(expectedMain(c));
      expect(groupMemberImageSupport({ memberIds: ["ada", "none"] }, (id) => (id === "ada" ? reads : undefined)), c.name).toEqual({ ada: expectedMain(c) });
    }
    expect(hostOf(cases[0]!).pictures.member(undefined)).toBeUndefined();
    expect(hostOf(cases[0]!).pictures.member({})).toBeUndefined();
    expect(roomMemberReadsPictures({ registry: { get: () => null } }, {})).toBeUndefined();
  });

  it("the answers published for a conversation: the bot's own model or its photo model, and under Auto the turn's own answer", () => {
    for (const c of cases) {
      const answers = hostOf(c).pictures.conversation(caseBot(c));
      expect(answers, c.name).toEqual({ picturesAccepted: expectedConversation(c), ...(c.main.auto ? { autoPictures: expectedAuto(c) } : {}) });
      // the app, holding the list it was sent and the Auto answer just published, says the same
      const sent = withCatalogPictures(caseEngines(c), caseCatalog(c));
      expect(directChatAcceptsPicture(sent, { ...caseBot(c), ...answers }), `the app: ${c.name}`).toBe(expectedConversation(c));
    }
    // an engine this server does not have reads nothing
    expect(botAcceptsPictures({ registry: { get: () => null } }, { modelSelection: { ...MAIN } })).toBe(false);
    expect(botAcceptsPictures({ registry: { get: () => null } }, {})).toBe(false);
  });

  it("under Auto a turn that carries pictures runs on a model that reads them, or says none does, exactly as published", () => {
    const withPicture = { text: 'what is this? <attached-image path="/a.png" name="a.png" />' };
    for (const c of cases) {
      if (!c.main.auto) continue;
      const bot = caseBot(c);
      // the bot's own engine as its turn lists it (the published answer reads the same rows)
      const { host } = hostOf(c);
      const listed = caseEngines(c)[0]!;
      const instance = { instanceId: listed.instanceId, driverKind: listed.driverKind, models: listed.models };
      const unranked = autoUnranked(host, instance, {});
      const own: AutoEngine = { instanceId: listed.instanceId, driverKind: listed.driverKind, displayName: listed.displayName,
        models: { default: listed.models.default, options: autoRows(host, instance, {}) }, ...(unranked.length ? { unranked } : {}), ...(listed.capabilities.images ? { images: true } : {}) };
      const request = { base: bot.modelSelection, engines: [own], catalog: caseCatalog(c) as CatalogLookup };
      expect(autoReadsPictures(request), c.name).toBe(expectedAuto(c));
      const pick = pickOrchestrationModel(request, withPicture);
      expect(pick.noPictureReader === true, c.name).toBe(!expectedAuto(c));
      if (expectedAuto(c)) {
        // the model that answers reads pictures, and so does everything a refusal climbs to
        expect(engineModelReadsPictures(own, pick.selection.model, request.catalog), c.name).toBe(true);
        for (const entry of pick.chain) expect(engineModelReadsPictures(own, entry.model, request.catalog), `${c.name}, chain ${entry.model}`).toBe(true);
      } else {
        expect(explainPick(pick), c.name).toContain("No model that reads pictures is available");
      }
    }
  });

  it("the list the app reads carries the catalogue's answer on every silent row", () => {
    for (const c of cases) {
      const [own] = withCatalogPictures(caseEngines(c), caseCatalog(c));
      const row = own!.models.options.find((option) => option.id === MAIN.model);
      if (c.main.row === "unlisted") expect(row, c.name).toBeUndefined();
      else if (c.main.row === "silent") expect(row?.images, c.name).toBe(c.main.catalog === "no" ? false : undefined);
      else expect(row?.images, c.name).toBe(c.main.row === "announced-yes");
    }
  });
});

describe("Auto's vision tier asks the row, not the catalogue alone", () => {
  // The catalogue must list a model for Auto to rank it at all, so only the
  // two catalogue answers are generated here.
  it("never picks a row announced as not reading pictures, and keeps a row announced as reading them", () => {
    for (const row of ROW_STATES) for (const says of CATALOG_SAYS) {
      if (row === "unlisted" || says === "unknown") continue;
      const engine: AutoEngine = {
        instanceId: "acme", driverKind: "acme", displayName: "Acme",
        models: { default: "acme-one", options: [{ id: "acme-one", label: "Acme One", ...(row === "silent" ? {} : { images: row === "announced-yes" }) }] },
      };
      const catalog: CatalogLookup = (_driver, id) => (id === "acme-one" ? { name: "Acme One", reasoning: true, vision: says === "yes", costInput: 1, costOutput: 2 } : undefined);
      expect(modelForTier(engine, "vision", catalog)?.id ?? null, `${row}, catalogue ${says}`).toBe(ROW_ANSWER[row][says] ? "acme-one" : null);
      // every other tier ranks the model whatever it reads
      expect(modelForTier(engine, "top", catalog)?.id, `${row}, catalogue ${says}, top tier`).toBe("acme-one");
    }
  });

  it("passes over the stronger row that cannot read pictures for the one that can", () => {
    const engine: AutoEngine = {
      instanceId: "acme", driverKind: "acme", displayName: "Acme",
      models: { default: "acme-strong", options: [{ id: "acme-strong", label: "Acme Strong", images: false }, { id: "acme-eye", label: "Acme Eye" }] },
    };
    const catalog: CatalogLookup = (_driver, id) => (id === "acme-strong"
      ? { reasoning: true, vision: true, costInput: 9, costOutput: 9 }
      : id === "acme-eye" ? { reasoning: true, vision: true, costInput: 1, costOutput: 1 } : undefined);
    expect(modelForTier(engine, "top", catalog)?.id).toBe("acme-strong");
    expect(modelForTier(engine, "vision", catalog)?.id).toBe("acme-eye");
  });
});

describe("under Auto, the chain of a turn that carries pictures", () => {
  const withPicture = { text: 'what is this? <attached-image path="/a.png" name="a.png" />' };
  const facts = (vision: boolean, cost: number) => ({ reasoning: true, vision, costInput: cost, costOutput: cost });
  const catalog: CatalogLookup = (_driver, id) => ({ "acme-strong": facts(false, 9), "acme-coder": facts(false, 5), "acme-eye": facts(true, 1) } as Record<string, ReturnType<typeof facts>>)[id];
  const engine = (rows: Row[], images = true): AutoEngine => ({ instanceId: "acme", driverKind: "acme", displayName: "Acme", ...(images ? { images: true } : {}), models: { default: rows[0]!.id, options: rows.map((row) => ({ label: row.id, ...row })) } });
  const base = { instanceId: "acme", model: "acme-strong", auto: true as const };

  it("with only a text-only row on an engine that takes pictures, no row is passed off as a reader", () => {
    // the review's case: the coding tier used to hand this row over in silence
    const request = { base, engines: [engine([{ id: "acme-strong" }, { id: "acme-coder" }])], catalog };
    expect(autoReadsPictures(request)).toBe(false);
    const pick = pickOrchestrationModel(request, withPicture);
    expect(pick.noPictureReader).toBe(true);
    // the turn still runs, on the model it took before this rule (the closest tier's), and now says what it could not do
    expect(pick.selection.model).toBe("acme-coder");
    expect(pick.reason).toBe("tier-fallback");
    expect(explainPick(pick)).toBe("Auto: acme-coder for this bot. No model that reads pictures is available for this turn, so the pictures were not read.");
  });

  it("takes the reader wherever it ranks, and keeps every blind row out of what a refusal climbs to", () => {
    const request = { base, engines: [engine([{ id: "acme-strong" }, { id: "acme-coder" }, { id: "acme-eye" }])], catalog };
    expect(autoReadsPictures(request)).toBe(true);
    const pick = pickOrchestrationModel(request, withPicture);
    expect(pick.noPictureReader).toBeUndefined();
    expect(pick.selection.model).toBe("acme-eye");
    // the bot's own model cannot read: it is not the way back for this turn
    expect(pick.chain).toEqual([{ instanceId: "acme", model: "acme-eye" }]);
    // the same engine with no picture in the message keeps its usual chain, blind rows included
    expect(pickOrchestrationModel(request, { text: "Design the architecture for the billing flow and weigh the trade-offs." }).chain).toContainEqual({ instanceId: "acme", model: "acme-strong" });
  });

  it("asks the engine too: a row that reads on an engine that takes no pictures is no reader", () => {
    const request = { base, engines: [engine([{ id: "acme-strong" }, { id: "acme-eye" }], false)], catalog };
    expect(autoReadsPictures(request)).toBe(false);
    expect(pickOrchestrationModel(request, withPicture).noPictureReader).toBe(true);
  });

  it("the published answer reads the rows the turn may take: a reader switched off, or one Auto never picks by itself, is no reader", () => {
    const listed = (rows: Row[]): ListedEngine => ({ instanceId: "acme", driverKind: "acme", displayName: "Acme", snapshot: { state: "available" }, capabilities: { images: true }, models: { default: rows[0]!.id, options: rows } });
    const bot = { modelSelection: base, ownerUserId: "ada" };
    const both = [{ id: "acme-strong" }, { id: "acme-eye" }];
    expect(hostOver([listed(both)], catalog).pictures.conversation(bot)).toEqual({ picturesAccepted: true, autoPictures: true });
    expect(hostOver([listed(both)], catalog, { off: [modelKey("acme", "acme-eye")] }).pictures.conversation(bot)).toEqual({ picturesAccepted: false, autoPictures: false });
    // a model of this computer is picked by hand only (D-20261119-027)
    expect(hostOver([listed([{ id: "acme-strong" }, { id: "desk-eye", images: true, local: true, custom: true }])], catalog).pictures.conversation(bot)).toEqual({ picturesAccepted: false, autoPictures: false });
    // and the bot's own model under Auto is read from its own row, wherever it is listed
    const ownLocal = { modelSelection: { instanceId: "acme", model: "desk-pen", auto: true as const }, ownerUserId: "ada" };
    expect(hostOver([listed([{ id: "desk-pen", images: false, local: true, custom: true }])], catalog).pictures.conversation(ownLocal).autoPictures).toBe(false);
    expect(hostOver([listed([{ id: "desk-pen", images: true, local: true, custom: true }])], catalog).pictures.conversation(ownLocal).autoPictures).toBe(true);
  });
});

describe("a model only its owner's list holds gets one answer at the save, on the wire and at the turn", () => {
  // The review's case: a text-only bot whose photo model is a model of its
  // owner's computer. The server's own list of that engine does not hold the
  // row; the list its owner is authorized to see does.
  const catalog: CatalogLookup = () => undefined;
  const writer: ListedEngine = { instanceId: "writer", driverKind: "acme", displayName: "Writer", snapshot: { state: "available" }, capabilities: { images: false }, models: { default: "pen", options: [{ id: "pen" }] } };
  const desk: ListedEngine = { instanceId: "desk", driverKind: "acme", displayName: "Desk", snapshot: { state: "available" }, capabilities: { images: true }, models: { default: "", options: [] } };
  const PRIVATE = { instanceId: "desk", model: "ada-desk::eye" };
  const bot = (owner: string) => ({ id: "b1", title: "", soul: "", ownerUserId: owner, modelSelection: { instanceId: "writer", model: "pen" }, imageModelSelection: { ...PRIVATE } });
  // the engines a turn may use, as the server lists them: no private row
  const turn: AutoEngine[] = [
    { instanceId: "writer", driverKind: "acme", displayName: "Writer", models: { default: "pen", options: [{ id: "pen", label: "pen" }] } },
    { instanceId: "desk", driverKind: "acme", displayName: "Desk", images: true, models: { default: "", options: [] } },
  ];
  const world = (images: boolean | undefined, off: string[] = []) => hostOver([writer, desk], catalog, {
    ownRows: { ada: { desk: [{ id: PRIVATE.model, label: "Eye", custom: true, local: true, ...(images === undefined ? {} : { images }) }] } },
    off,
    turn,
  });
  const save = (w: ReturnType<typeof world>, owner: string) => checkedPhotoModel({ ...PRIVATE }, {
    checked: () => ({ ok: true, selection: { ...PRIVATE } }),
    engine: (instanceId) => w.pictures.engine(instanceId, owner),
    catalog,
    main: bot(owner).modelSelection,
  });
  const places = (w: ReturnType<typeof world>, owner: string) => ({
    save: save(w, owner).ok,
    wire: w.pictures.conversation(bot(owner)).picturesAccepted,
    turn: w.leaf.photoDetour(bot(owner), bot(owner).modelSelection, { origin: "person" }, false)?.reason === "photos",
    autoTurn: w.leaf({ bot: { ...bot(owner), modelSelection: { ...bot(owner).modelSelection, auto: true } }, threadId: "t1", speaker: { origin: "person" }, role: "orchestration", text: "what is this?", photos: 1 })?.pick.reason === "photos",
  });

  it("its owner saves it, the phone is told yes and the turn runs on it", () => {
    for (const images of [true, undefined]) expect(places(world(images), "ada"), `row ${images}`).toEqual({ save: true, wire: true, turn: true, autoTurn: true });
    // the owner's id as a bot may hold it reads the same list
    expect(places(world(true), " Ada "), "owner id written another way").toEqual({ save: true, wire: true, turn: true, autoTurn: true });
  });

  it("a private row announced as not reading pictures is refused at the save, on the wire and at the turn", () => {
    expect(places(world(false), "ada")).toEqual({ save: false, wire: false, turn: false, autoTurn: false });
  });

  it("another person's list does not hold the row: nothing is published and no turn runs on it", () => {
    const other = places(world(true), "bob");
    expect(other.wire).toBe(false);
    expect(other.turn).toBe(false);
    expect(other.autoTurn).toBe(false);
  });

  it("the owner's switch still applies to the row at the turn", () => {
    const w = world(true, [modelKey(PRIVATE.instanceId, PRIVATE.model)]);
    expect(w.leaf.photoDetour(bot("ada"), bot("ada").modelSelection, { origin: "person" }, false)).toBeNull();
  });

  it("reads the owner's list only for a row the engine's own list does not hold, and once for every thread wired in the same run", async () => {
    // rows the engine lists: the published answers cost no read of the owner's list
    const listed = hostOf(cases.find((c) => !c.main.auto && c.main.row === "announced-yes" && c.photo?.row === "announced-yes")!);
    for (let thread = 0; thread < 50; thread += 1) listed.pictures.conversation({ modelSelection: { ...MAIN }, imageModelSelection: { ...PHOTO } });
    expect(listed.reads.count).toBe(0);
    // the private row: one read serves the fifty threads of this run
    const rows: Row[] = [{ id: PRIVATE.model, label: "Eye", custom: true, local: true, images: true }];
    const w = hostOver([writer, desk], catalog, { ownRows: { ada: { desk: rows } }, turn });
    for (let thread = 0; thread < 50; thread += 1) expect(w.pictures.conversation(bot("ada")).picturesAccepted).toBe(true);
    expect(w.reads.count).toBe(1);
    // nothing is kept past the run: a list that changed is read again
    await Promise.resolve();
    rows[0] = { ...rows[0]!, images: false };
    expect(w.pictures.conversation(bot("ada")).picturesAccepted).toBe(false);
    expect(w.reads.count).toBe(2);
  });

  it("the room's answer reads the member's own model on its owner's list too", () => {
    const w = hostOver([{ ...desk }], catalog, { ownRows: { ada: { desk: [{ id: "ada-desk::pen", custom: true, local: true, images: false }] } } });
    const member = (owner: string) => ({ ownerUserId: owner, modelSelection: { instanceId: "desk", model: "ada-desk::pen" } });
    // its owner's list says the row reads none; a list that does not hold it leaves the engine's answer
    expect(w.pictures.member(member("ada"))).toBe(false);
    expect(w.pictures.member(member("bob"))).toBe(true);
  });
});

describe("the answer on the wire", () => {
  const model = { instanceId: MAIN.instanceId, model: MAIN.model };
  function views(accepted: (bot: { modelSelection: { model: string }; imageModelSelection?: { model: string }; ownerUserId?: string | null }) => { picturesAccepted: boolean; autoPictures?: boolean }) {
    const store = new Store(() => model);
    const bot = store.createBot({ name: "Ada" }, { seedMessages: false });
    const firstThread = bot.threadId;
    const side = store.createTask(bot.id, "Side")!;
    store.patchTask(bot.id, side.threadId, { modelSelection: { instanceId: MAIN.instanceId, model: "side-model" } });
    store.patchBot(bot.id, { imageModelSelection: { ...PHOTO } });
    const wire = createBotWireViews({
      store,
      threadsWithActiveCoordination: () => new Set(),
      cacheKeepWarmStatus: () => undefined,
      turnContinuationPending: () => false,
      approvalLevelOf: () => null,
      threadBusy: () => false,
      outstandingDirect: () => [],
      botMainThread: () => undefined,
      workFolderFor: () => ({}),
      isOrganization: () => false,
      defaultTurnPayerFor: () => "owner" as never,
      ...(accepted ? { picturesAccepted: accepted as never } : {}),
    });
    return { store, wire, botId: bot.id, firstThread, sideThread: side.threadId };
  }

  it("publishes Auto with the thread approval that governs a move to another engine", () => {
    const { store, wire, botId, sideThread } = views((bot) => {
      const allowed = "approvalMode" in bot && bot.approvalMode === "full";
      return { picturesAccepted: allowed };
    });
    store.patchBot(botId, { approvalMode: "ask" });
    // Only a delegated thread can have a wider approval level than its bot.
    store.patchTask(botId, sideThread, { modelSelection: { ...model, auto: true }, approvalMode: "full", approvalOwn: "delegated" });
    expect(store.projectBotForTask(botId, sideThread)?.approvalMode).toBe("full");
    const wired = wire.wireBot(store.bot(botId)!);
    expect(wired.picturesAccepted).toBe(false);
    expect(wired.tasks?.find((task) => task.threadId === sideThread)?.picturesAccepted).toBe(true);
  });

  it("publishes one answer for the bot and one per thread, each on the model it runs on with the bot's photo model", () => {
    const asked: Array<{ model: string; photo?: string }> = [];
    const { store, wire, botId, firstThread, sideThread } = views((bot) => {
      asked.push({ model: bot.modelSelection.model, ...(bot.imageModelSelection ? { photo: bot.imageModelSelection.model } : {}) });
      // the test now answers in the shape the server publishes; the side thread also gets an Auto answer
      return bot.modelSelection.model === "side-model" ? { picturesAccepted: true, autoPictures: false } : { picturesAccepted: false };
    });
    const record = store.bot(botId)!;
    const wired = wire.wireBot(record);
    expect(wired.picturesAccepted).toBe(false);
    expect(wired.tasks?.find((task) => task.threadId === sideThread)?.picturesAccepted).toBe(true);
    expect(wired.tasks?.find((task) => task.threadId === firstThread)?.picturesAccepted).toBe(false);
    // the Auto answer rides beside it, only where the test gave one
    expect(wired.tasks?.find((task) => task.threadId === sideThread)?.autoPictures).toBe(false);
    expect(Object.hasOwn(wired, "autoPictures")).toBe(false);
    // a thread wired alone finds its bot, so its photo model still counts
    asked.length = 0;
    expect(wire.wireTask(store.taskByThread(botId, sideThread)!, record.modelSelection).picturesAccepted).toBe(true);
    expect(asked).toEqual([{ model: "side-model", photo: PHOTO.model }]);
  });

  it("publishes nothing, and no key, when no test is given", () => {
    const { store, wire, botId } = views(undefined as never);
    const wired = wire.wireBot(store.bot(botId)!);
    expect(Object.hasOwn(wired, "picturesAccepted")).toBe(false);
    expect(wired.tasks?.every((task) => !Object.hasOwn(task, "picturesAccepted"))).toBe(true);
  });
});
