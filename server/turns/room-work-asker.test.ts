import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import type { TurnSpeaker } from "../engines/engine-access.ts";
import { createCardRequesterKey } from "../index-leaves/cardRequesterKey.ts";
import { createThreadPersonKey } from "../index-leaves/threadPersonKey.ts";
import { handedSpeaker, roomCardAsker, roomTurnAsker, roomWorkThreads, withRoomWork, workSpeaker } from "./room-work-asker.ts";

const DATA_DIR = mkdtempSync(join(tmpdir(), "room-asker-"));
afterAll(() => rmSync(DATA_DIR, { recursive: true, force: true }));

const line = (id: string, sender?: string, more: Record<string, unknown> = {}) => ({ id, role: "user", kind: "text", at: 1, ...(sender ? { sender: { id: sender, name: sender } } : {}), ...more });

/** One room (thread "room", group "g") and conversations with one bot; "gone" has no account any more. */
function world(input: { room?: unknown[]; nodes?: Array<Record<string, any>>; speakers?: Record<string, TurnSpeaker>; solo?: boolean; owner?: string }) {
  const nodes = new Map((input.nodes ?? []).map((node) => [node.id, { rootId: node.id, threadId: "room", botId: "b1", status: "queued", ...node }]));
  const speakers = new Map(Object.entries(input.speakers ?? {}));
  const messages = (threadId: string): any[] => (threadId === "room" ? input.room ?? [] : []);
  const host: Record<string, any> = {
    DATA_DIR, IDENTITY: { kind: input.solo ? "solo" : "perspicax" },
    principals: { byId: (id: string) => ({ id, ...(id === "gone" ? { erasedAt: 1 } : {}) }) },
    coordinator: { node: (id: string) => nodes.get(id), active: () => [...nodes.values()], all: () => [...nodes.values()], runningIn: () => [...nodes.values()].filter((node) => node.status === "running") },
    activeInternalGenerationByThread: new Map(), directCoordinationSettlers: new Map(),
    turnSpeakers: speakers,
    turnSpeakerPrincipals: { get: (threadId: string) => (speakers.get(threadId) as { principalId?: string } | undefined)?.principalId },
    roomRoutineSpeaker: () => null,
    peerSpeaker: (fromBotId: string, threadId: string) => {
      const speaker = speakers.get(threadId) as { origin?: string; principalId?: string } | undefined;
      return { origin: "peer", fromBotId, principalId: speaker?.principalId ?? "", ...(speaker?.origin === "owner-routine" ? { routine: true, routinePayer: "payer" } : {}) };
    },
    orgSpeakerPrincipal: () => "owner",
    store: {
      messagesFor: messages, activePath: messages, messageById: (threadId: string, id: string) => messages(threadId).find((row) => row.id === id) ?? null,
      groupByThread: (threadId: string) => (threadId === "room" ? { id: "g" } : undefined),
      taskByThread: () => (input.owner ? { ownerPrincipalId: input.owner } : undefined),
      bot: (id: string) => ({ id }),
    },
  };
  return { host, node: (id: string) => nodes.get(id) as any };
}
const person = (principalId: string) => ({ origin: "person", principalId, groupId: "g" });
const turn = { threadId: "room", groupId: "g" };

describe("whom room work speaks for", () => {
  it("the author of the line its tree keeps, whoever wrote since", () => {
    const { host, node } = world({ room: [line("m1", "ada"), line("m2", "ben")], nodes: [
      { id: "asked", groupId: "g", askedIn: "m1", request: "m1" }, { id: "earlier", groupId: "g", request: "m1" },
      { id: "child", rootId: "asked", parentId: "asked", groupId: "g", botId: "b2" },
    ] });
    for (const id of ["asked", "earlier", "child"]) expect(workSpeaker(host, node(id))).toEqual(person("ada"));
    expect(roomTurnAsker(host, { ...turn, nodeId: "child" })).toEqual({ speaker: person("ada"), work: { askedIn: "m1" }, gone: false });
  });

  it("work from a conversation with one bot speaks for that conversation's person", () => {
    const nodes = [{ id: "root", threadId: "own" }, { id: "child", rootId: "root", parentId: "root", groupId: "g", botId: "b2" }];
    const said = world({ room: [line("m2", "gone")], nodes, speakers: { own: { origin: "person", principalId: "ada" } } });
    expect(roomTurnAsker(said.host, { ...turn, nodeId: "child" })).toMatchObject({ speaker: person("ada"), gone: false });
    const read = world({ room: [line("m2", "ben")], nodes, owner: "ada" });
    expect(workSpeaker(read.host, read.node("child"))).toEqual(person("ada"));
  });

  it("a routine's hand-off keeps the routine's lineage", () => {
    const { host, node } = world({ room: [line("m2", "ben")], speakers: { own: { origin: "owner-routine", principalId: "ada" } }, nodes: [
      { id: "root", threadId: "own" }, { id: "child", rootId: "root", parentId: "root", groupId: "g", botId: "b2" }, { id: "next", rootId: "root", parentId: "child", threadId: "room", groupId: "g", botId: "b3" },
    ] });
    for (const id of ["child", "next"]) expect(workSpeaker(host, node(id))).toEqual({ origin: "peer", fromBotId: "b1", principalId: "ada", routine: true, routinePayer: "payer" });
  });

  it("when nobody can say who asked, it speaks for nobody on an organization server", () => {
    const nodes = [{ id: "old", groupId: "g" }, { id: "removed", groupId: "g", request: "m0" }, { id: "automatic", groupId: "g", askedIn: "" }];
    const organization = world({ room: [line("m2", "ben")], nodes });
    expect(workSpeaker(organization.host, organization.node("old"))).toEqual({ origin: "person" });
    expect(workSpeaker(organization.host, organization.node("removed"))).toEqual({ origin: "person" });
    // automation asked: the room's rule for a turn no person asked for
    expect(workSpeaker(organization.host, organization.node("automatic"))).toEqual({ origin: "operator" });
    const solo = world({ solo: true, room: [line("m2", "ben")], nodes });
    expect(workSpeaker(solo.host, solo.node("old"))).toEqual({ origin: "operator" });
  });

  it("a person whose account is gone: the turn does not run", () => {
    const { host } = world({ room: [line("m1", "gone"), line("m2", "ada")], nodes: [{ id: "asked", groupId: "g", askedIn: "m1" }] });
    expect(roomTurnAsker(host, { ...turn, nodeId: "asked" }).gone).toBe(true);
    expect(roomTurnAsker(host, { ...turn, askedIn: "m1" }).gone).toBe(true);
  });
});

describe("an ordinary round", () => {
  it("speaks for whoever opened it, and what goes on after a row of its for the same person", () => {
    // the row was posted after another member's line
    const { host } = world({ room: [line("m1", "ada"), line("m2", "ben"), { id: "card", role: "bot", parentId: "m2", roomWork: { askedIn: "m1" } }] });
    expect(roomTurnAsker(host, { ...turn, askedIn: "m2" })).toEqual({ speaker: person("ben"), work: { askedIn: "m2" }, gone: false });
    expect(roomTurnAsker(host, { ...turn, askedIn: "m1" }).speaker).toEqual(person("ada"));
    expect(roomTurnAsker(host, { ...turn, cardId: "card" }).speaker).toEqual(person("ada"));
  });

  it("opened by a line that names nobody, goes on for the room's latest person, never one who is gone", () => {
    expect(roomTurnAsker(world({ room: [line("m1", "ada"), line("auto")] }).host, { ...turn, askedIn: "auto" })).toEqual({ speaker: person("ada"), work: { askedIn: "m1" }, gone: false });
    expect(roomTurnAsker(world({ room: [line("m1", "gone"), line("auto")] }).host, { ...turn, askedIn: "auto" })).toEqual({ speaker: { origin: "operator" }, work: { askedIn: "" }, gone: false });
  });
});

describe("a turn that goes on for an earlier one", () => {
  it("answers what that one answered, whoever wrote since", () => {
    const { host } = world({ room: [line("m1", "ada"), line("m2", "ben")] });
    expect(roomTurnAsker(host, { ...turn, work: { askedIn: "m1" } })).toEqual({ speaker: person("ada"), work: { askedIn: "m1" }, gone: false });
    expect(roomTurnAsker(host, { ...turn, work: { askedIn: "" } })).toEqual({ speaker: { origin: "operator" }, work: { askedIn: "" }, gone: false });
  });

  it("keeps the person of work handed in from another conversation, and so do the turns after it", () => {
    const { host, node } = world({ room: [line("m2", "ben")], speakers: { own: { origin: "person", principalId: "ada" } }, nodes: [
      { id: "root", threadId: "own" }, { id: "handed", rootId: "root", parentId: "root", groupId: "g" },
      { id: "resumed", groupId: "g", askedUnder: "handed" }, { id: "next", rootId: "resumed", parentId: "resumed", groupId: "g", botId: "b2" },
    ] });
    expect(roomTurnAsker(host, { ...turn, work: { askedUnder: "handed" } })).toEqual({ speaker: person("ada"), work: { askedUnder: "handed" }, gone: false });
    for (const id of ["resumed", "next"]) expect(workSpeaker(host, node(id))).toEqual(person("ada"));
  });

  it("a row of an earlier release is the work of the one person who had written there, when nothing was handed in", () => {
    const row = { id: "row", role: "bot", parentId: "m2" };
    const from = (room: unknown[], nodes?: Array<Record<string, any>>) => roomTurnAsker(world({ room, nodes }).host, { ...turn, cardId: "row" });
    expect(from([line("m1", "ada"), line("m2", "ada"), row, line("m3", "ben")])).toEqual({ speaker: person("ada"), work: { askedIn: "m2" }, gone: false });
    expect(from([line("m1", "ada"), line("m2", "ben"), row]).unknown).toBe(true);
    expect(from([line("m1", "ada"), line("auto"), row]).unknown).toBe(true);
    expect(from([line("m1", "ada"), row], [{ id: "handed", groupId: "g", parentId: "root", status: "completed" }]).unknown).toBe(true);
    // written by this release after the turn, on purpose with nobody
    expect(from([line("m1", "ada"), { ...row, roomWork: {} }]).unknown).toBe(true);
  });

  it("does not run on an organization server when nothing says who asked", () => {
    const rows = [line("m1", "ada"), line("m2", "ben"), { id: "card", role: "bot", parentId: "m2" }];
    const { host } = world({ room: rows });
    const unknown = { speaker: { origin: "person" }, work: {}, gone: false, unknown: true };
    expect(roomTurnAsker(host, { ...turn, askedIn: "removed" })).toEqual(unknown);
    expect(roomTurnAsker(host, { ...turn, work: { askedUnder: "removed" } })).toEqual(unknown);
    expect(roomTurnAsker(host, { ...turn, cardId: "card" })).toEqual(unknown);
    expect(roomTurnAsker(host, turn)).toEqual(unknown);
    // a personal server keeps its rule
    expect(roomTurnAsker(world({ solo: true, room: rows }).host, { ...turn, askedIn: "removed" }).speaker).toEqual(person("ben"));
    // the person's own line there names nobody either: the turn keeps which it was
    const own = { room: [line("mine", undefined, { provenance: "person" }), line("auto")], solo: true };
    expect(roomTurnAsker(world(own).host, { ...turn, askedIn: "mine" })).toMatchObject({ speaker: { origin: "operator" }, work: { askedIn: "mine" } });
    expect(roomTurnAsker(world(own).host, { ...turn, askedIn: "auto" })).toMatchObject({ speaker: { origin: "operator" }, work: { askedIn: "" } });
    expect(roomTurnAsker(world({ solo: true }).host, turn)).toEqual({ speaker: { origin: "operator" }, work: { askedIn: "" }, gone: false });
  });
});

describe("whom a conversation opened from a room belongs to", () => {
  const key = (host: Record<string, any>) => createThreadPersonKey(() => ({ ...host, directRequestOwners: new Map(), threadStarters: new Map(), linePersonKey: (row: any) => row?.sender?.id }))("room");
  it("the person its turn works for, never the last one who wrote", () => {
    const room = [line("m1", "ada"), line("m2", "ben")];
    expect(key(world({ room, speakers: { room: person("ada") as TurnSpeaker } }).host)).toBe("ada");
    expect(key(world({ room, speakers: { room: person("ben") as TurnSpeaker } }).host)).toBe("ben");
    expect(key(world({ room, speakers: { room: { origin: "operator" } } }).host)).toBeUndefined();
    expect(key(world({ solo: true, room, speakers: { room: person("ada") as TurnSpeaker } }).host)).toBe("ben");
  });

  it("each person has their own work threads with a teammate", () => {
    const { host } = world({ speakers: { room: person("ada") as TurnSpeaker } });
    Object.assign(host, { openedThreadOwner: () => "ada", threadStarters: new Map([["t-ada", "ada"], ["t-ben", "ben"]]) });
    const theirs = roomWorkThreads(host, {}, "room", {})!;
    expect([theirs.owner, theirs.mine("t-ada"), theirs.mine("t-ben"), theirs.mine("t-other")]).toEqual(["ada", true, false, false]);
    expect(roomWorkThreads(host, {}, "own", {})).toBeUndefined();
  });
});

describe("what a room's work reaches next", () => {
  it("a hop to another conversation speaks for who asked, also after someone else's turn in the room", () => {
    const { host, node } = world({ room: [line("m1", "ada"), line("m2", "ben")], nodes: [{ id: "asked", groupId: "g", askedIn: "m1" }], speakers: { room: { origin: "person", principalId: "ben" } } });
    expect(handedSpeaker(host, node("asked"), "b1")).toEqual({ origin: "peer", fromBotId: "b1", principalId: "ada" });
  });

  const card = (id: string, more = {}, row = {}) => ({ id, role: "bot", kind: "options", from: { botId: "b1" }, card: { requestId: id, ...more }, ...row }) as any;

  it.each([
    ["a permission or a question", { card: { requestId: "r" } }], ["a key", { kind: "secret", secret: { target: "ttsKey" } }], ["a sign-in", { kind: "signin", signIn: { site: "example.com" } }],
  ])("%s keeps what the turn that posts it answers", (_what, fields) => {
    const { host } = world({ room: [line("m1", "ada"), line("m2", "ben")], nodes: [{ id: "now", groupId: "g", askedIn: "m1", status: "running" }] });
    const posted = { id: "c", role: "bot", from: { botId: "b1" }, ...fields } as any;
    expect(withRoomWork(host, "room", posted).roomWork).toEqual({ askedIn: "m1" });
    expect(withRoomWork(host, "own", posted)).toBe(posted);
    // another bot's card is not this turn's
    expect(withRoomWork(host, "room", { ...posted, from: { botId: "b2" } }).roomWork).toBeUndefined();
    const text = { id: "t", role: "bot", kind: "text", from: { botId: "b1" } } as any;
    expect(withRoomWork(host, "room", text)).toBe(text);
  });

  it("an open card stays with the person whose work posted it, whichever turn runs now", () => {
    const { host } = world({ room: [line("m1", "ada"), line("m2", "ben")], speakers: { own: { origin: "person", principalId: "ada" } }, nodes: [
      { id: "parked", groupId: "g", askedIn: "m1", status: "waiting", cards: ["c1"] }, { id: "now", groupId: "g", askedIn: "m2", status: "running" },
      { id: "root", threadId: "own" }, { id: "handed", rootId: "root", parentId: "root", groupId: "g", status: "completed" },
    ] });
    expect(roomCardAsker(host, "room", card("c1"))).toBe("ada");
    expect(roomCardAsker(host, "room", card("c2", {}, { roomWork: { askedIn: "m1" } }))).toBe("ada");
    expect(roomCardAsker(host, "room", card("c2", {}, { roomWork: { askedUnder: "handed" } }))).toBe("ada");
    // it kept its work, and no person can be named
    for (const roomWork of [{ askedIn: "" }, { askedIn: "removed" }, { askedUnder: "removed" }, {}]) expect(roomCardAsker(host, "room", card("c2", {}, { roomWork }))).toBeNull();
    // it kept nothing: the running turn says nothing of it
    expect(roomCardAsker(host, "room", card("c2"))).toBeUndefined();
    expect(roomCardAsker(host, "room", card("c2", { answered: "allow" }, { roomWork: { askedIn: "m1" } }))).toBeUndefined();
    expect(roomCardAsker(host, "own", card("c2"))).toBeUndefined();
  });

  it("the requester a card names is that same person, else whoever wrote before it", () => {
    const requester = (row: any) => {
      const { host } = world({ room: [line("m1", "ada"), line("m2", "ben"), row, line("m3", "cleo")], nodes: [{ id: "now", groupId: "g", askedIn: "m3", status: "running" }] });
      return createCardRequesterKey(() => ({ ...host, linePersonKey: (message: any) => message?.sender?.id }))("room", "c2");
    };
    expect(requester(card("c2", {}, { roomWork: { askedIn: "m1" } }))).toBe("ada");
    expect(requester(card("c2"))).toBe("ben");
  });
});
