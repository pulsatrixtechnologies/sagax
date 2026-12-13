// Every place on the server that decides whether a picture is read gives the
// answer of the one shared test (shared/picture-read.ts), on every generated
// combination of engine, row, catalogue, Auto and photo model
// (shared/picture-read.fixtures.ts): the turn's photo pick, Auto's vision
// tier, the save of a photo model, the answer published for a room member,
// the answer published for a conversation (WireBot.picturesAccepted,
// WireTask.picturesAccepted), and the list the app reads.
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
  expectedConversation,
  expectedMain,
  expectedPhoto,
  pictureCases,
  type PictureCase,
} from "../../shared/picture-read.fixtures.ts";
import { withCatalogPictures } from "../../shared/picture-read.ts";
import { checkedPhotoModel } from "../bots/photo-model.ts";
import { groupMemberImageSupport } from "../groups/group-member-engines.ts";
import { createBotWireViews } from "../index-leaves/botWireViews.ts";
import { Store } from "../store.ts";
import { modelForTier, pickPhotoModel, type AutoEngine, type CatalogLookup } from "./model-auto.ts";
import { botAcceptsPictures, pictureEngineOf, roomMemberReadsPictures, type PictureRegistry } from "./picture-engines.ts";

/** The server's registry for one case: adapters that announce the engine's
 * flag, the rows each engine lists, and each engine's last known state. */
function registryOf(c: PictureCase): PictureRegistry {
  const engines = caseEngines(c);
  const find = (instanceId: string) => engines.find((engine) => engine.instanceId === instanceId);
  return {
    get: (instanceId) => {
      const engine = find(instanceId);
      return engine ? { driverKind: engine.driverKind, models: engine.models, adapter: { capabilities: { images: engine.capabilities.images } } } : null;
    },
    knownSnapshot: (instanceId) => find(instanceId)?.snapshot,
  };
}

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
      const registry = registryOf(c);
      const saved = checkedPhotoModel({ ...PHOTO }, {
        checked: () => ({ ok: true, selection: { ...PHOTO } }),
        engine: (instanceId) => pictureEngineOf(registry, instanceId),
        catalog: caseCatalog(c),
        main: caseBot(c).modelSelection,
      });
      // A save does not need the engine up or the row listed now: the turn checks that.
      expect(saved.ok, c.name).toBe(c.photo.takes && ROW_ANSWER[c.photo.row][c.photo.catalog]);
    }
  });

  it("a room member answers with its own model, never with its photo model", () => {
    for (const c of cases) {
      const reads = roomMemberReadsPictures(registryOf(c), caseBot(c), caseCatalog(c));
      expect(reads, c.name).toBe(expectedMain(c));
      expect(groupMemberImageSupport({ memberIds: ["ada", "none"] }, (id) => (id === "ada" ? reads : undefined)), c.name).toEqual({ ada: expectedMain(c) });
    }
    expect(roomMemberReadsPictures(registryOf(cases[0]!), undefined)).toBeUndefined();
    expect(roomMemberReadsPictures(registryOf(cases[0]!), {})).toBeUndefined();
  });

  it("the answer published for a conversation is the bot's own model or its photo model", () => {
    for (const c of cases) expect(botAcceptsPictures(registryOf(c), caseBot(c), caseCatalog(c)), c.name).toBe(expectedConversation(c));
    // an engine this server does not have reads nothing
    expect(botAcceptsPictures({ get: () => null }, { modelSelection: { ...MAIN } })).toBe(false);
    expect(botAcceptsPictures({ get: () => null }, {})).toBe(false);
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

describe("the answer on the wire", () => {
  const model = { instanceId: MAIN.instanceId, model: MAIN.model };
  function views(accepted: (bot: { modelSelection: { model: string }; imageModelSelection?: { model: string } }) => boolean) {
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

  it("publishes one answer for the bot and one per thread, each on the model it runs on with the bot's photo model", () => {
    const asked: Array<{ model: string; photo?: string }> = [];
    const { store, wire, botId, firstThread, sideThread } = views((bot) => {
      asked.push({ model: bot.modelSelection.model, ...(bot.imageModelSelection ? { photo: bot.imageModelSelection.model } : {}) });
      return bot.modelSelection.model === "side-model";
    });
    const record = store.bot(botId)!;
    const wired = wire.wireBot(record);
    expect(wired.picturesAccepted).toBe(false);
    expect(wired.tasks?.find((task) => task.threadId === sideThread)?.picturesAccepted).toBe(true);
    expect(wired.tasks?.find((task) => task.threadId === firstThread)?.picturesAccepted).toBe(false);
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
