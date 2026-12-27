import { afterEach, describe, expect, it } from "vitest";

import * as journal from "../messages/message-db.ts";
import type { GroupRecord, Message } from "../store.ts";
import { cancelScheduledRoomMessagesOf, createScheduledRoomMessages, type ScheduledRoomHost } from "./scheduled-room-message-service.ts";

const ADA = "pr_ada";
const GRACE = "pr_grace";
const DUE = 1_800_000_000_000;

afterEach(() => {
  journal.settleChatFollowups(journal.chatFollowups().map((row) => row.id), null);
});

/** One room with two people, and what a person's line does to it. The
 * transcript and the room outlive a "restart"; the service does not. */
function room() {
  const group = { id: "room", threadId: "thread", humanIds: [ADA, GRACE], memberIds: [], dm: false } as unknown as GroupRecord;
  const messages: Message[] = [];
  const state = { now: DUE - 60_000, working: false, ready: true, maintenance: false, disabled: new Set<string>() };
  const held: string[] = [];
  const mentioned: string[] = [];
  const host: ScheduledRoomHost = {
    get followupsReady() { return state.ready; },
    get workspaceMaintenance() { return { active: state.maintenance }; },
    IDENTITY: { kind: "perspicax" },
    store: {
      group: (id) => id === group.id ? group : undefined,
      groupTaskByThread: (_id, threadId) => threadId === group.threadId ? {} : undefined,
      messagesFor: () => messages,
    },
    groupPostAllowed: (current, viewerId) => Boolean(viewerId) && (current.humanIds ?? []).includes(viewerId!) && !state.disabled.has(viewerId!),
    groupThreadIsWorking: () => state.working,
    startGroupTurn: (_groupId, text, _replyTo, sendId, _mode, _queueId, options) => {
      messages.push({ id: `m${messages.length}`, at: state.now, role: "user", kind: "text", text, sendId, sender: options.sender, via: options.via, typed: options.typed } as Message);
    },
    notifyRoomMentions: (_groupId, _threadId, text) => { mentioned.push(text); },
  };
  const service = () => createScheduledRoomMessages(() => host, { applyRoomHolds: (_id, text) => { held.push(text); }, now: () => state.now });
  return { group, messages, state, held, mentioned, service };
}

const input = (text = "standup at ten") => ({
  groupId: "room", threadId: "thread", text, at: DUE,
  author: { id: ADA, session: true, sender: { name: "Ada", id: ADA }, trigger: { kind: "owner" as const } },
});

const restart = () => journal.closeMessageDb();

describe("a room message scheduled for later", () => {
  it("is never posted once its author's account is deleted, and another person's still is", () => {
    const { messages, state, service } = room();
    const scheduled = service();
    scheduled.schedule(input("from Ada"));
    scheduled.schedule({ ...input("from Grace"), author: { id: GRACE, session: true, sender: { name: "Grace", id: GRACE }, trigger: { kind: "owner" as const } } });
    cancelScheduledRoomMessagesOf(ADA);
    state.now = DUE;
    scheduled.tick();
    expect(messages.map((message) => message.text)).toEqual(["from Grace"]);
    expect(JSON.stringify(journal.chatFollowups("scheduled"))).not.toContain("from Ada");
  });

  it("is not posted before its time, then posted once with its author", () => {
    const { messages, state, held, mentioned, service } = room();
    const scheduled = service();
    scheduled.schedule(input());
    scheduled.tick();
    expect(messages).toEqual([]);
    state.now = DUE;
    scheduled.tick();
    scheduled.tick();
    expect(messages).toEqual([expect.objectContaining({ text: "standup at ten", sender: { name: "Ada", id: ADA } })]);
    expect(held).toEqual(["standup at ten"]);
    expect(mentioned).toEqual(["standup at ten"]);
    expect(journal.chatFollowups("scheduled")).toEqual([]);
  });

  it("is posted once when its time passes during a restart", () => {
    const { messages, state, service } = room();
    service().schedule(input());
    restart();
    state.now = DUE + 3_600_000;
    state.ready = false;
    service().tick();
    expect(messages).toEqual([]);
    state.ready = true;
    service().tick();
    restart();
    service().tick();
    expect(messages.map((message) => message.text)).toEqual(["standup at ten"]);
  });

  it("is not posted again when the server stopped between posting it and retiring its row", () => {
    const { messages, state, service } = room();
    const { id } = service().schedule(input());
    const row = journal.chatFollowups("scheduled")[0]!;
    state.now = DUE;
    service().tick();
    journal.saveChatFollowup(row);
    restart();
    service().tick();
    expect(messages.map((message) => message.sendId)).toEqual([id]);
    expect(journal.chatFollowups("scheduled")).toEqual([]);
  });

  it("waits while the room works, then is posted", () => {
    const { state, messages, service } = room();
    service().schedule(input());
    state.now = DUE;
    state.working = true;
    service().tick();
    expect(messages).toEqual([]);
    expect(journal.chatFollowups("scheduled")).toHaveLength(1);
    expect(journal.chatFollowups("channel")).toEqual([]);
    state.working = false;
    service().tick();
    expect(messages.map((message) => message.text)).toEqual(["standup at ten"]);
  });

  it("is not posted when its author leaves while it waits for the room", () => {
    const { group, state, messages, service } = room();
    service().schedule(input());
    state.now = DUE;
    state.working = true;
    service().tick();
    group.humanIds = [GRACE];
    state.working = false;
    service().tick();
    expect(messages).toEqual([]);
  });

  it("is still posted when the same send id was meanwhile used to send something now", () => {
    const { state, messages, service } = room();
    const sendId = "client-send-id-0001";
    service().schedule({ ...input(), sendId });
    messages.push({ id: "now", at: state.now, role: "user", kind: "text", text: "sent now", sendId } as Message);
    state.now = DUE;
    service().tick();
    expect(messages.map((message) => message.text)).toEqual(["sent now", "standup at ten"]);
  });

  it("does not hand one person's schedule to another who uses the same send id", () => {
    const { service } = room();
    const sendId = "client-send-id-0001";
    service().schedule({ ...input(), sendId });
    expect(() => service().schedule({ ...input(), sendId, author: { id: GRACE, session: true } })).toThrow(/sendId/);
  });

  it.each([
    ["left the room", (r: ReturnType<typeof room>) => { r.group.humanIds = [GRACE]; }],
    ["had their account disabled", (r: ReturnType<typeof room>) => { r.state.disabled.add(ADA); }],
    ["saw the room archived", (r: ReturnType<typeof room>) => { r.group.archivedAt = DUE; }],
  ])("is not posted when its author %s", (_why, change) => {
    const current = room();
    current.service().schedule(input());
    change(current);
    restart();
    current.state.now = DUE;
    current.service().tick();
    current.group.humanIds = [ADA, GRACE];
    current.group.archivedAt = undefined;
    current.state.disabled.clear();
    current.service().tick();
    expect(current.messages).toEqual([]);
  });

  it("keeps the operator at this computer out once they leave a local room", () => {
    const current = room();
    const host = current.service();
    host.schedule({ ...input(), author: { id: ADA, session: false } });
    current.group.humanIds = [GRACE];
    current.state.now = DUE;
    host.tick();
    expect(current.messages).toEqual([]);
  });

  it("waits while the workspace is being restored", () => {
    const { state, messages, service } = room();
    service().schedule(input());
    state.now = DUE;
    state.maintenance = true;
    service().tick();
    expect(messages).toEqual([]);
    state.maintenance = false;
    service().tick();
    expect(messages).toHaveLength(1);
  });

  it("returns the same schedule for a repeated send id, and refuses another text under it", () => {
    const { service } = room();
    const sendId = "client-send-id-0001";
    const first = service().schedule({ ...input(), sendId });
    expect(service().schedule({ ...input(), sendId })).toEqual(first);
    expect(() => service().schedule({ ...input("another"), sendId })).toThrow(/sendId/);
    expect(journal.chatFollowups("scheduled")).toHaveLength(1);
  });

  it("returns a waiting schedule to a retry that arrives after its time", () => {
    const { state, messages, service } = room();
    const sendId = "client-send-id-0001";
    const first = service().schedule({ ...input(), sendId });
    state.now = DUE;
    state.working = true;
    service().tick();
    expect(service().schedule({ ...input(), sendId })).toEqual(first);
    state.working = false;
    service().tick();
    expect(messages.map((message) => message.text)).toEqual(["standup at ten"]);
  });

  it("refuses a time that is not in the future", () => {
    const { state, service } = room();
    state.now = DUE;
    expect(() => service().schedule(input())).toThrow(/future/);
    expect(journal.chatFollowups("scheduled")).toEqual([]);
  });
});
