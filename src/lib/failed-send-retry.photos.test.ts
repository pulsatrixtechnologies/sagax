// A direct chat whose own engine takes no pictures can still attach one when
// the bot's photo model is available and can read it. Paste, send and retry
// share this check. A room does not.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, Group, InstanceInfo } from "@/state/store";
import { currentTaskBot } from "@/state/store/model";
import { withCatalogPictures } from "../../shared/picture-read";
import { setLocale } from "@/lib/i18n";
import type { FailedComposerSend } from "./drafts";
import { buildFailedSendRetry, composerImageTargetsSupport } from "./failed-send-retry";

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
});
