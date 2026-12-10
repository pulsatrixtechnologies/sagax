// @vitest-environment happy-dom
// #7048: in a room, a pasted image is offered when the bot that will answer
// the draft can open one. The answer is judged for the responders of that
// very draft: the bots it @mentions, else the room's default. A bot the
// viewer knows only through the room (someone else's, shared with them) has
// no engine of her own to read (publicProfileBot), yet the room runs it on
// one and announces which: its engine decides there, as it does for the
// owner's own bot. Whoever writes (the owner or a colleague) gets the same
// answer, and the paste uploads the image under those rules, as the + menu
// and a drop do.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, GroupDefaultResponder, InstanceInfo } from "@/state/store";
import { botPublicProfile } from "../../shared/bot-public-profile";
import { restoreComposerDraft } from "@/lib/drafts";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  bots: [] as Bot[],
  instances: [] as InstanceInfo[],
  groups: [] as Group[],
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})), useStore: () => ({
    state: {
      ...original.initialState,
      bots: fixture.bots,
      groups: fixture.groups,
      instances: fixture.instances,
      config: { ...original.initialState.config, viewer: { principalId: "owner-1", name: "Ada" } },
    },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";
import { setLocale } from "@/lib/i18n";

/** An engine that opens pictures; `instanceId` names it. */
const engine = (instanceId: string, images: boolean): InstanceInfo => ({
  instanceId, driverKind: "fake", displayName: "Fake",
  snapshot: { state: "available" }, models: { default: "fake" },
  capabilities: { agentsMcp: true, images },
} as unknown as InstanceInfo);

/** A bot of the viewer's, on `instanceId`. */
const bot = (id: string, name: string, instanceId: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `${id}-thread`, name, title: "", description: "", color: "blue",
  notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId, model: "fake" },
  ...extra,
});

/** A room the viewer is not the owner of: its bots reach her as public
 * profiles (groupMemberBots), with no engine of their own (publicProfileBot).
 * `public: true` marks one the room shows by its profile alone; the others
 * are the viewer's own bots. */
const room = (
  defaultResponder: GroupDefaultResponder,
  humanIds: string[],
  members: Array<{ id: string; name: string; instanceId: string; public?: boolean; hidden?: boolean; ownerUserId?: string }>,
): { group: Group; bots: Bot[] } => {
  const bots = members.map((member) => member.public
    ? { ...botPublicProfile({ id: member.id, name: member.name, color: "teal", avatarUrl: null }),
        threadId: "", description: "", notifications: false, unread: false, messages: [],
        modelSelection: { instanceId: "", model: "" },
        ownerUserId: member.ownerUserId ?? "other-1", publicProfile: true as const }
    : bot(member.id, member.name, member.instanceId, { hidden: member.hidden, ownerUserId: member.ownerUserId ?? "owner-1" }));
  const group: Group = {
    id: "room-1", threadId: "room-thread", name: "Team room",
    memberIds: members.map((member) => member.id),
    humanIds,
    defaultResponder,
    bulletin: "", unread: false, createdAt: 1,
    tasks: [{ threadId: "room-thread", title: "Team room", createdAt: 1 }],
    messages: [],
    memberProfiles: members.map((member) => botPublicProfile({ id: member.id, name: member.name, color: "teal", avatarUrl: null })),
    // #7048: the engine the room runs each member on, announced with the room
    memberEngines: Object.fromEntries(members.map((member) => [member.id, member.instanceId])),
    // #7048: server-computed boolean per member for whether its engine opens pictures
    memberImageSupport: Object.fromEntries(
      members.map((member) => [member.id, member.instanceId === "vision"]),
    ),
  };
  return { group, bots };
};

const OWNER = "owner-1";
const COLLEAGUE = "colleague-1";

let host: HTMLDivElement;
let root: Root;
const draftId = "group:room-1:room-thread";
// GroupView hands every member over (groupMemberBots), profiles included.
const render = (group: Group) => flushSync(() => root.render(createElement(Composer, {
  group,
  members: group.memberIds.flatMap((id) => {
    const own = fixture.bots.find((candidate) => candidate.id === id);
    return own ? [own] : [{ ...botPublicProfile({ id, name: id, color: "teal", avatarUrl: null }), threadId: "", description: "", notifications: false, unread: false, messages: [], modelSelection: { instanceId: "", model: "" }, publicProfile: true as const }];
  }),
})));

const type = (value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  const input = host.querySelector<HTMLTextAreaElement>("textarea")!;
  flushSync(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

/** Uploads the picture the server took, as one request per stored file. */
const uploads = () => (vi.mocked(fetch) as unknown as { mock: { calls: unknown[][] } }).mock.calls
  .map(([url]) => String(url)).filter((url) => url.startsWith("/api/attachments"));

const errors = () => fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "error");

/** Pastes a picture and waits for the upload or the refusal line. */
const pasteImage = async () => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "sketch.png", { type: "image/png" }));
  host.querySelector("textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  for (let attempt = 0; attempt < 20 && uploads().length === 0 && errors().length === 0; attempt += 1) {
    await flushSync(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await flushSync(() => {});
  }
  await flushSync(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockClear();
  fixture.bots = [];
  fixture.groups = [];
  fixture.instances = [engine("vision", true), engine("plain", false)];
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ path: "/api/attachments/sketch.png", mime: "image/png", bytes: 4 }), { status: 200, headers: { "content-type": "application/json" } })));
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("#7048: pasting an image in a room", () => {
  it("a colleague pastes into a room whose default responder is a shared bot on an engine that opens pictures", async () => {
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "vision", public: true },
    ]);
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    expect(host.querySelector("textarea")).not.toBeNull();
    await pasteImage();
    expect(uploads().length).toBeGreaterThan(0);
    expect(errors()).toHaveLength(0);
  });

  it("a colleague's paste is refused with a reason when that bot's engine cannot open pictures", async () => {
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "plain", public: true },
    ]);
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    await pasteImage();
    expect(uploads()).toHaveLength(0);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: expect.stringContaining("image") }));
  });

  it("an owner's bot with no engine of its own still refuses, as the + menu and a drop do", async () => {
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "" },
    ]);
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    await pasteImage();
    expect(uploads()).toHaveLength(0);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: expect.stringContaining("image") }));
  });

  it("an @mention of one bot judges that bot, not the room's default", async () => {
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "plain", public: true },
      { id: "ember", name: "Ember", instanceId: "vision", public: true },
    ]);
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    type("@Ember look at this");
    await pasteImage();
    expect(uploads().length).toBeGreaterThan(0);
    expect(errors()).toHaveLength(0);
  });

  it("a colleague who is not the owner pastes into the issue's room: two people and a bot", async () => {
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE, "third-1"], [
      { id: "scout", name: "Scout", instanceId: "vision", public: true },
    ]);
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    await pasteImage();
    expect(uploads().length).toBeGreaterThan(0);
    expect(errors()).toHaveLength(0);
  });

  // #7048 reviewer: when the engine is absent from the colleague's instance
  // list, the server-computed boolean memberImageSupport decides.
  it("a colleague pastes when the server's boolean says the engine opens pictures, even if the engine is absent from her instance list", async () => {
    // remove "vision" from the colleague's instance list so it is absent
    fixture.instances = [engine("plain", false)];
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "vision", public: true },
    ]);
    // memberImageSupport.vision === true (the server computed it)
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    await pasteImage();
    expect(uploads().length).toBeGreaterThan(0);
    expect(errors()).toHaveLength(0);
  });

  it("a colleague's paste is refused with a reason when the server's boolean says the engine cannot open pictures, even if the engine is absent from her instance list", async () => {
    // remove "plain" from the colleague's instance list so it is absent
    fixture.instances = [engine("vision", true)];
    const { group, bots } = room({ kind: "member", botId: "scout" }, [OWNER, COLLEAGUE], [
      { id: "scout", name: "Scout", instanceId: "plain", public: true },
    ]);
    // memberImageSupport.scout === false (the server computed it)
    fixture.bots = bots;
    fixture.groups = [group];
    render(group);
    await pasteImage();
    expect(uploads()).toHaveLength(0);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: expect.stringContaining("image") }));
  });
});