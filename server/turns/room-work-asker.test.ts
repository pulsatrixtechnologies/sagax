import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import type { TurnSpeaker } from "../engines/engine-access.ts";
import { handedSpeaker, roomCardAsker, roomTurnAsker, workSpeaker } from "./room-work-asker.ts";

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
    coordinator: { node: (id: string) => nodes.get(id), active: () => [...nodes.values()], runningIn: () => [...nodes.values()].filter((node) => node.status === "running") },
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
    expect(roomTurnAsker(host, { ...turn, nodeId: "child" })).toEqual({ speaker: person("ada"), askedIn: "m1", gone: false });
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
  it("speaks for whoever opened it, and a card's continuation for the request the card came from", () => {
    const { host } = world({ room: [line("m1", "ada"), { id: "card", role: "bot", parentId: "m1" }, line("m2", "ben")] });
    expect(roomTurnAsker(host, { ...turn, askedIn: "m2" })).toEqual({ speaker: person("ben"), askedIn: "m2", gone: false });
    expect(roomTurnAsker(host, { ...turn, askedIn: "m1" }).speaker).toEqual(person("ada"));
    expect(roomTurnAsker(host, { ...turn, cardId: "card" }).speaker).toEqual(person("ada"));
  });

  it("opened by a line that names nobody, goes on for the room's latest person, never one who is gone", () => {
    expect(roomTurnAsker(world({ room: [line("m1", "ada"), line("auto")] }).host, { ...turn, askedIn: "auto" })).toEqual({ speaker: person("ada"), askedIn: "m1", gone: false });
    expect(roomTurnAsker(world({ room: [line("m1", "gone"), line("auto")] }).host, { ...turn, askedIn: "auto" })).toEqual({ speaker: { origin: "operator" }, askedIn: "", gone: false });
    expect(roomTurnAsker(world({}).host, turn)).toEqual({ speaker: { origin: "operator" }, askedIn: "", gone: false });
  });
});

describe("what a room's work reaches next", () => {
  it("a hop to another conversation speaks for who asked, also after someone else's turn in the room", () => {
    const { host, node } = world({ room: [line("m1", "ada"), line("m2", "ben")], nodes: [{ id: "asked", groupId: "g", askedIn: "m1" }], speakers: { room: { origin: "person", principalId: "ben" } } });
    expect(handedSpeaker(host, node("asked"), "b1")).toEqual({ origin: "peer", fromBotId: "b1", principalId: "ada" });
  });

  it("an open card asks the person whose work it holds, a parked one included", () => {
    const { host } = world({ room: [line("m1", "ada"), line("m2", "ben")], nodes: [
      { id: "parked", groupId: "g", askedIn: "m1", status: "waiting", cards: ["c1"] }, { id: "now", groupId: "g", askedIn: "m2", status: "running" },
    ] });
    const card = (id: string, more = {}) => ({ id, role: "bot", kind: "options", from: { botId: "b1" }, card: { requestId: id, ...more } }) as any;
    expect(roomCardAsker(host, "room", card("c1"))).toBe("ada");
    expect(roomCardAsker(host, "room", card("c2"))).toBe("ben");
    expect(roomCardAsker(host, "room", card("c2", { answered: "allow" }))).toBeUndefined();
    expect(roomCardAsker(host, "own", card("c2"))).toBeUndefined();
  });
});
