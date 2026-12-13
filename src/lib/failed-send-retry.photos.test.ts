// A direct chat whose own engine takes no pictures can still attach one when
// the bot's photo model is available and can read it. Paste, send and retry
// share this check. A room does not.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, Group, InstanceInfo } from "@/state/store";
import { currentTaskBot } from "@/state/store/model";
import { engineOffersPictureModel, mainModelReadsPictures, modelReadsPictures, photoChoiceReadsPictures, withCatalogPictures } from "../../shared/picture-read";
import { caseAppBot, caseCatalog, caseEngines, expectedConversation, expectedMain, expectedPhoto, pictureCases } from "../../shared/picture-read.fixtures";
import { setLocale } from "@/lib/i18n";
import type { FailedComposerSend } from "./drafts";
import { buildFailedSendRetry, composerImageTargetsSupport } from "./failed-send-retry";
import { captureTarget } from "./screen-capture-to-bot";

const engine = (
  instanceId: string,
  images: boolean,
  models: Array<{ id: string; images?: boolean }>,
  state = "available",
): InstanceInfo => ({
  instanceId,
  displayName: instanceId,
  driverKind: "codex",
  access: "api",
  cliDefault: instanceId,
  snapshot: { state, authenticated: true },
  capabilities: { images },
  models: {
    default: models[0]?.id ?? "",
    options: models.map((row) => ({ id: row.id, label: row.id, ...(row.images === undefined ? {} : { images: row.images }) })),
  },
} as InstanceInfo);

const bot = (over: Partial<Bot> = {}): Bot => ({
  id: "bot-1",
  threadId: "t1",
  name: "Ada",
  title: "",
  description: "",
  notifications: false,
  color: "green",
  unread: false,
  modelSelection: { instanceId: "writer", model: "nimbus-large" },
  imageModelSelection: { instanceId: "lens", model: "lens-eye" },
  messages: [],
  ...over,
} as Bot);

const textOnly = engine("writer", false, [{ id: "nimbus-large" }]);
const lens = (images?: boolean, state = "available") => engine("lens", true, [{ id: "lens-eye", ...(images === undefined ? {} : { images }) }], state);
const photoText = "see <attached-image path=\"/tmp/pic.png\">";

const support = (instances: InstanceInfo[], current = bot(), group?: Group) =>
  composerImageTargetsSupport(instances, current, group, [], "ada");

const failed = { id: "f1", sendId: "s1", text: "see", requestText: photoText, threadId: "t1" } as FailedComposerSend;

beforeEach(() => setLocale("en"));

describe("direct chat counts an eligible photo model", () => {
  it("accepts a photo when the main engine takes none and the photo model can read it", () => {
    const check = support([textOnly, lens(true)]);
    expect(check.botSupportsImages(bot())).toBe(false);
    expect(check.imageTargetsSupport(photoText, "chat")).toBe(true);
    const showRefusal = vi.fn();
    const action = buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, {
      imageTargetsSupport: check.imageTargetsSupport,
      streamDown: () => false,
      isCurrentPerson: () => true,
      showRefusal,
      onDeferred: () => {},
    });
    expect(action?.type).toBe("send");
    expect(showRefusal).not.toHaveBeenCalled();
  });

  it("keeps that choice on the thread a retry reads", () => {
    const threaded = currentTaskBot({ ...bot(), tasks: [{ threadId: "t1" }] } as Bot, "t1");
    expect(threaded.imageModelSelection).toEqual({ instanceId: "lens", model: "lens-eye" });
    expect(support([textOnly, lens(true)], threaded).imageTargetsSupport(photoText, "chat")).toBe(true);
  });

  it("still refuses when the photo model is missing, closed, or known not to read pictures", () => {
    expect(support([textOnly]).imageTargetsSupport(photoText, "chat")).toBe(false);
    expect(support([textOnly, lens(true, "unavailable")]).imageTargetsSupport(photoText, "chat")).toBe(false);
    expect(support([textOnly, engine("lens", true, [{ id: "other" }])]).imageTargetsSupport(photoText, "chat")).toBe(false);
    expect(support([textOnly, lens(false)]).imageTargetsSupport(photoText, "chat")).toBe(false);
    const showRefusal = vi.fn();
    const action = buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, {
      imageTargetsSupport: support([textOnly, lens(false)]).imageTargetsSupport,
      streamDown: () => false,
      isCurrentPerson: () => true,
      showRefusal,
      onDeferred: () => {},
    });
    expect(action).toBeNull();
    expect(showRefusal).toHaveBeenCalled();
  });

  it("refuses a pasted photo, and the retry, when the catalogue says that silent row cannot read pictures", () => {
    // Text-only main engine, photo row with no pictures flag, catalogue vision false.
    // The turn would drop that pick, so the composer must not send it.
    const shown = withCatalogPictures([textOnly, lens()], (_driver, id) => (id === "lens-eye" ? { vision: false } : undefined));
    expect(shown[1]?.models.options[0]?.images).toBe(false);
    expect(support(shown).botSupportsImages(bot())).toBe(false);
    expect(support(shown).imageTargetsSupport(photoText, "chat")).toBe(false);
    const showRefusal = vi.fn();
    const action = buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, {
      imageTargetsSupport: support(shown).imageTargetsSupport,
      streamDown: () => false,
      isCurrentPerson: () => true,
      showRefusal,
      onDeferred: () => {},
    });
    expect(action).toBeNull();
    expect(showRefusal).toHaveBeenCalled();
  });

  it("retries on the photo model when the catalogue does not call that silent row blind", () => {
    const shown = withCatalogPictures([textOnly, lens()], () => undefined);
    expect(shown[1]?.models.options[0]?.images).toBeUndefined();
    const showRefusal = vi.fn();
    const action = buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, {
      imageTargetsSupport: support(shown).imageTargetsSupport,
      streamDown: () => false,
      isCurrentPerson: () => true,
      showRefusal,
      onDeferred: () => {},
    });
    expect(action?.type).toBe("send");
    expect(showRefusal).not.toHaveBeenCalled();
  });

  it("does not count the photo model for a room", () => {
    const room = { id: "g1", peopleDm: false } as Group;
    expect(support([textOnly, lens(true)], bot(), room).imageTargetsSupport(photoText, "chat")).toBe(false);
  });

  it("refuses a retry when the pinned model cannot read pictures, even if its engine can and the photo engine is offline", () => {
    // Mixed catalogue: one row reads pictures, the pinned row does not.
    // The saved photo engine is offline, so only the main model could accept.
    const mixed = engine("writer", true, [{ id: "nimbus-large", images: false }, { id: "nimbus-eye", images: true }]);
    const pinned = bot({
      modelSelection: { instanceId: "writer", model: "nimbus-large" },
      imageModelSelection: { instanceId: "lens", model: "lens-eye" },
    });
    const offline = [mixed, lens(true, "unavailable")];
    expect(support(offline, pinned).botSupportsImages(pinned)).toBe(false);
    expect(support(offline, pinned).imageTargetsSupport(photoText, "chat")).toBe(false);
    const showRefusal = vi.fn();
    const action = buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, {
      imageTargetsSupport: support(offline, pinned).imageTargetsSupport,
      streamDown: () => false,
      isCurrentPerson: () => true,
      showRefusal,
      onDeferred: () => {},
    });
    expect(action).toBeNull();
    expect(showRefusal).toHaveBeenCalled();
  });
});

/** Paste, send, drop, the durable queue, retry and a screen capture ask the
 * direct-chat answer. The settings row and the photo menu ask the same row
 * test. None of them may accept a pinned blind row on their own. */
function pictureGates(instances: InstanceInfo[], current: Bot) {
  const check = support(instances, current);
  const showRefusal = vi.fn();
  const retry = buildFailedSendRetry({ type: "send", botId: current.id }, "draft-1", failed, {
    imageTargetsSupport: check.imageTargetsSupport,
    streamDown: () => false,
    isCurrentPerson: () => true,
    showRefusal,
    onDeferred: () => {},
  });
  const own = instances.find((instance) => instance.instanceId === current.modelSelection.instanceId);
  const photoEngine = instances.find((instance) => instance.instanceId === current.imageModelSelection?.instanceId);
  const room = { id: "g1", defaultResponder: { kind: "member", botId: current.id } } as Group;
  const roomCheck = composerImageTargetsSupport(instances, current, room, [current], "ada");
  return [
    { name: "paste, send, drop and the queue", accept: check.imageTargetsSupport(photoText, "chat") === true },
    { name: "retry", accept: retry !== null },
    { name: "screen capture", accept: captureTarget({ selectedId: current.id, bots: [current], instances })?.images === true },
    { name: "settings row", accept: mainModelReadsPictures(own, current.modelSelection, undefined, current.autoPictures) },
    { name: "photo choice", accept: photoChoiceReadsPictures(photoEngine, current.imageModelSelection) },
    { name: "room send", accept: roomCheck.imageTargetsSupport(photoText, "chat") === true },
  ];
}

describe("every picture gate shares the row test", () => {
  const mixed = engine("writer", true, [{ id: "nimbus-large", images: false }, { id: "nimbus-eye", images: true }]);
  const offline = lens(true, "unavailable");
  const pinned = bot({
    modelSelection: { instanceId: "writer", model: "nimbus-large" },
    imageModelSelection: { instanceId: "lens", model: "lens-eye" },
  });

  it("walks the list and refuses a pinned blind row when the photo engine is offline", () => {
    const gates = pictureGates([mixed, offline], pinned);
    for (const gate of gates) expect(gate.accept, gate.name).toBe(false);
    const blind = mixed.models.options.find((option) => option.id === "nimbus-large");
    const eye = mixed.models.options.find((option) => option.id === "nimbus-eye");
    expect(modelReadsPictures(blind)).toBe(false);
    expect(modelReadsPictures(eye)).toBe(true);
    expect(engineOffersPictureModel(mixed)).toBe(true);
  });

  it("walks the list and keeps Auto, a readable sibling, and an available photo model", () => {
    const auto = bot({
      modelSelection: { instanceId: "writer", model: "nimbus-large", auto: true },
      imageModelSelection: { instanceId: "lens", model: "lens-eye" },
    });
    const sibling = bot({
      modelSelection: { instanceId: "writer", model: "nimbus-eye" },
      imageModelSelection: { instanceId: "lens", model: "lens-eye" },
    });
    for (const gate of pictureGates([mixed, offline], auto)) {
      const allowed = gate.name === "paste, send, drop and the queue" || gate.name === "retry" || gate.name === "screen capture" || gate.name === "settings row" || gate.name === "room send";
      expect(gate.accept, gate.name).toBe(allowed);
    }
    for (const gate of pictureGates([mixed, offline], sibling)) {
      const allowed = gate.name !== "photo choice";
      expect(gate.accept, gate.name).toBe(allowed);
    }
    const photoOnly = pictureGates([textOnly, lens(true)], bot());
    for (const gate of photoOnly) {
      const allowed = gate.name !== "settings row" && gate.name !== "room send";
      expect(gate.accept, gate.name).toBe(allowed);
    }
  });
});

describe("every picture gate of the app, on every generated combination", () => {
  // The list the app holds is the server's, with the catalogue's answer
  // stamped on each silent row (instancesForViewer). The expected answers are
  // the table written by hand in shared/picture-read.fixtures.ts.
  it("gives the shared answer at paste, send, drop, the queue, retry, a screen capture, the settings row and a room send", () => {
    const cases = pictureCases();
    expect(cases).toHaveLength(3528);
    for (const c of cases) {
      const instances = withCatalogPictures(caseEngines(c), caseCatalog(c)) as unknown as InstanceInfo[];
      // the bot as the app holds it: under Auto it carries the server's answer (caseAppBot)
      const current = bot({ ...caseAppBot(c), imageModelSelection: caseAppBot(c).imageModelSelection ?? null } as Partial<Bot>);
      const gates = Object.fromEntries(pictureGates(instances, current).map((gate) => [gate.name, gate.accept]));
      expect(gates, c.name).toEqual({
        "paste, send, drop and the queue": expectedConversation(c),
        retry: expectedConversation(c),
        "screen capture": expectedConversation(c),
        "settings row": expectedMain(c),
        "photo choice": expectedPhoto(c),
        "room send": expectedMain(c),
      });
    }
  });
});


describe("every gate judges the thread the picture goes to, never the bot's default", () => {
  // One engine, two rows: "pen" reads no pictures, "eye" does. No photo model.
  const writer = engine("writer", true, [{ id: "pen", images: false }, { id: "eye", images: true }]);
  const pen = { instanceId: "writer", model: "pen" };
  const eye = { instanceId: "writer", model: "eye" };
  /** Every direct-chat gate, for a bot open on one of its threads. */
  function threadGates(profile: Bot, threadId: string) {
    const open = { ...profile, threadId } as Bot;
    // the composer and the durable queue resolve the thread first (useComposerSession, use-failed-send-keep)
    const check = support([writer], currentTaskBot(open, threadId));
    const retry = buildFailedSendRetry({ type: "send", botId: open.id }, "draft-1", { ...failed, threadId } as FailedComposerSend, {
      imageTargetsSupport: check.imageTargetsSupport, streamDown: () => false, isCurrentPerson: () => true, showRefusal: vi.fn(), onDeferred: () => {},
    });
    const capture = captureTarget({ selectedId: open.id, bots: [open], instances: [writer] });
    return {
      "paste, send, drop and the queue": check.imageTargetsSupport(photoText, "chat") === true,
      retry: retry !== null,
      "screen capture": capture?.images === true,
      "capture draft": capture?.draftId,
    };
  }
  const all = (accept: boolean, threadId: string) => ({ "paste, send, drop and the queue": accept, retry: accept, "screen capture": accept, "capture draft": `bot:bot-1:${threadId}` });

  it("a thread pinned on a model that reads pictures, on a bot whose own model reads none", () => {
    const profile = bot({ modelSelection: pen, imageModelSelection: null, tasks: [{ threadId: "t1" }, { threadId: "t2", modelSelection: eye }] } as Partial<Bot>);
    expect(threadGates(profile, "t2")).toEqual(all(true, "t2"));
    expect(threadGates(profile, "t1")).toEqual(all(false, "t1"));
  });

  it("and the reverse: a thread pinned on a model that reads none, on a bot whose own model reads them", () => {
    const profile = bot({ modelSelection: eye, imageModelSelection: null, tasks: [{ threadId: "t1" }, { threadId: "t2", modelSelection: pen }] } as Partial<Bot>);
    expect(threadGates(profile, "t2")).toEqual(all(false, "t2"));
    expect(threadGates(profile, "t1")).toEqual(all(true, "t1"));
  });

  it("a thread under Auto reads its own answer from the server, not the bot's", () => {
    const auto = { ...pen, auto: true as const };
    const profile = bot({ modelSelection: auto, autoPictures: true, imageModelSelection: null, tasks: [{ threadId: "t1", autoPictures: true }, { threadId: "t2", modelSelection: auto, autoPictures: false }] } as Partial<Bot>);
    expect(threadGates(profile, "t2")).toEqual(all(false, "t2"));
    expect(threadGates(profile, "t1")).toEqual(all(true, "t1"));
  });

  it("a capture that has to open the bot judges the thread it opens to", () => {
    const profile = bot({ modelSelection: pen, imageModelSelection: null, tasks: [{ threadId: "t1" }, { threadId: "t2", modelSelection: eye }] } as Partial<Bot>);
    const opened = (threadId: string) => captureTarget({ selectedId: "a-room", bots: [profile], instances: [writer], opensTo: () => threadId });
    expect(opened("t2")).toEqual({ botId: "bot-1", draftId: "bot:bot-1:t2", open: true, images: true });
    expect(opened("t1")).toEqual({ botId: "bot-1", draftId: "bot:bot-1:t1", open: true, images: false });
  });

  it("a room member under Auto reads the server's answer: the one on the bot, else the room's for that member", () => {
    const member = bot({ modelSelection: { ...pen, auto: true }, imageModelSelection: null } as Partial<Bot>);
    const room = (answer?: boolean) => ({ id: "g1", defaultResponder: { kind: "member", botId: member.id }, ...(answer === undefined ? {} : { memberImageSupport: { [member.id]: answer } }) }) as Group;
    const asks = (current: Bot, group: Group) => composerImageTargetsSupport([writer], current, group, [current], "ada").imageTargetsSupport(photoText, "chat");
    expect(asks({ ...member, autoPictures: false } as Bot, room(true))).toBe(false);
    expect(asks({ ...member, autoPictures: true } as Bot, room(false))).toBe(true);
    expect(asks(member, room(false))).toBe(false);
    expect(asks(member, room(true))).toBe(true);
    // no answer at all (an older server): the rows decide, and "eye" is a row Auto may pick
    expect(asks(member, room())).toBe(true);
  });
});
