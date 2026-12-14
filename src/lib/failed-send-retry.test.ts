import { describe, expect, it, vi } from "vitest";
import type { AppState, Bot, Group } from "@/state/store/model";
import type { FailedComposerSend } from "./drafts";
import { buildFailedSendRetry, composerImageTargetsSupport } from "./failed-send-retry";

// The gate reads the pinned row. An unmarked row still follows the engine.
const engine = (instanceId: string, images: boolean) =>
  ({
    instanceId,
    capabilities: { images },
    models: { default: "demo", options: [{ id: "demo", label: "demo" }] },
    snapshot: { state: "available" },
  }) as unknown as AppState["instances"][number];
const bot = (id: string, instanceId: string, extra: Partial<Bot> = {}) =>
  ({ id, name: id, threadId: `${id}-thread`, modelSelection: { instanceId, model: "demo" }, ...extra }) as unknown as Bot;
const room = (memberImageSupport: Record<string, boolean>) =>
  ({ id: "room-1", memberImageSupport }) as unknown as Group;

const direct = (instances: AppState["instances"], target: Bot | undefined) =>
  composerImageTargetsSupport(instances, target, undefined, [], "viewer-1").imageTargetsSupport("look", "chat");

describe("whether the bot that answers takes a picture", () => {
  // upstream #8829: the picture was refused whenever the engine list could
  // not be read, even for a bot whose engine opens pictures.
  it("takes an engine list that was not read as unknown, so the server decides", () => {
    expect(direct([], bot("scout", "vision"))).toBe(true);
  });

  it("follows the listed engine's own answer", () => {
    expect(direct([engine("vision", true)], bot("scout", "vision"))).toBe(true);
    expect(direct([engine("plain", false)], bot("scout", "plain"))).toBe(false);
  });

  it("says no to an engine missing from a list that was read", () => {
    expect(direct([engine("vision", true)], bot("scout", "gone"))).toBe(false);
  });

  it("says no without a bot, whatever the list", () => {
    expect(direct([], undefined)).toBe(false);
    expect(direct([engine("vision", true)], undefined)).toBe(false);
  });

  it("keeps the room's own answer for each member when the list was not read (#7048)", () => {
    const shared = bot("ember", "", { publicProfile: true } as Partial<Bot>);
    const own = bot("scout", "vision");
    const supports = (group: Group, candidate: Bot) =>
      composerImageTargetsSupport([], undefined, group, [shared, own], "viewer-1").botSupportsImages(candidate);
    expect(supports(room({ ember: true, scout: true }), shared)).toBe(true);
    expect(supports(room({ ember: false, scout: false }), shared)).toBe(false);
    expect(supports(room({}), shared)).toBe(false);
    // The viewer's own bot: the room's answer when it gave one, else unknown.
    expect(supports(room({ scout: false }), own)).toBe(false);
    expect(supports(room({}), own)).toBe(true);
  });
});

// A retry sends again words that were typed in the message box: cancelling it
// before it leaves puts them back there, as for the first send. A room send
// has no such cancel, so it carries no mark.
describe("a retry of a message typed in the message box", () => {
  const failed = { id: "f1", sendId: "s1", text: "Check the report", requestText: "Check the report", threadId: "t1" } as FailedComposerSend;
  const deps = { imageTargetsSupport: () => true, streamDown: () => false, isCurrentPerson: () => true, showRefusal: vi.fn(), onDeferred: vi.fn() };

  it("says the words left the box, in a bot's conversation", () => {
    expect(buildFailedSendRetry({ type: "send", botId: "bot-1" }, "draft-1", failed, deps))
      .toMatchObject({ type: "send", botId: "bot-1", sendId: "s1", text: "Check the report", fromMessageBox: true });
    expect(buildFailedSendRetry({ type: "sendGroup", groupId: "room-1" }, "draft-1", failed, deps))
      .not.toHaveProperty("fromMessageBox");
  });
});
