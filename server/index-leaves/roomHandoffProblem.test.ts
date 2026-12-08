// M-20261207-060: a bot's own turn in a group two people made together (a root)
// answers to the room's rule only: the bot, the room's thread, its seat.
// D-20261207-070: work one bot hands another stays in that group when both
// are members. Every edge that leaves the group stays refused.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { turnPayer } from "../engines/engine-credentials.ts";
import { setSameOwner } from "../peers/peer-roster.ts";
import { sandboxPrincipalForTurn } from "../sandbox/user-sandbox-routing.ts";
import { createCoordinatorValidate } from "./coordinatorValidate.ts";
import { createRoomHandoffProblem, createRoomRootProblem } from "./roomHandoffProblem.ts";

type Bot = { id: string; name: string; owner: string; hidden?: boolean; section?: string; peers?: string[] };
type Room = { id: string; threadId: string; memberIds: string[]; dm?: boolean };

const bots: Record<string, Bot> = {
  nimbus: { id: "nimbus", name: "Nimbus", owner: "ada" },
  helper: { id: "helper", name: "Nimbus Helper", owner: "ada" },
  orion: { id: "orion", name: "Orion", owner: "ben" },
};
const launchMembers = ["nimbus", "orion"];
const rooms: Record<string, Room> = {
  // a group Ada and Ben made together, each with a bot in it
  launch: { id: "launch", threadId: "t-launch", memberIds: launchMembers },
  // a group of Ada's bots only
  mine: { id: "mine", threadId: "t-mine", memberIds: ["nimbus", "helper"] },
  // another room, Ada's helper alone
  side: { id: "side", threadId: "t-side", memberIds: ["helper"] },
  // another room that also holds both people's bots
  joint: { id: "joint", threadId: "t-joint", memberIds: ["orion", "helper"] },
};
const secretThreads = new Set<string>();

function makeHost() {
  const store = {
    bot: (id: string) => bots[id],
    group: (id: string) => rooms[id],
    groupTaskByThread: (groupId: string, threadId: string) => rooms[groupId]?.threadId === threadId ? { threadId } : undefined,
    taskByThread: (botId: string, threadId: string) => threadId === `t-${botId}` || secretThreads.has(threadId) ? { threadId } : undefined,
    isConfidentialThread: (threadId: string) => secretThreads.has(threadId),
  };
  const host: Record<string, any> = {
    store,
    oneOwnerRoom: (room: Room, also?: Bot) => {
      const members = [...room.memberIds.map((id) => bots[id]!), ...(also ? [also] : [])];
      return members.every((member) => member.owner === members[0]!.owner);
    },
    resolveManagedNameFor: () => null,
    peerReviews: new Map<string, string>(),
    fullAccessForSource: () => false,
  };
  host.roomHandoffProblem = createRoomHandoffProblem(() => host);
  host.roomRootProblem = createRoomRootProblem(() => host);
  host.coordinatorValidate = createCoordinatorValidate(() => host);
  return host;
}

const inLaunch = (botId: string) => ({ groupId: "launch", threadId: "t-launch", botId });
const child = (id: string, place: { groupId?: string; threadId: string; botId: string }) =>
  ({ id, rootId: "r1", parentId: "r1", ...place, status: "queued", executions: 0 });

describe("a bot's own turn in a group two people made (M-20261207-060)", () => {
  beforeEach(() => setSameOwner((a, b) => (a as unknown as Bot).owner === (b as unknown as Bot).owner));
  afterEach(() => {
    setSameOwner(null);
    rooms.launch.memberIds = launchMembers;
    delete bots.nimbus.peers;
    secretThreads.clear();
  });

  it("the root rule admits the bot's own turn, and its seat in the group is a place", () => {
    const host = makeHost();
    expect(host.roomRootProblem(inLaunch("nimbus"))).toBeUndefined();
    // The seat is not a crossing. Work that stays or leaves is judged on the edge.
    expect(host.roomHandoffProblem(inLaunch("nimbus"))).toBeUndefined();
  });

  it("work that stays in the group reaches a member; work that leaves stays refused (D-20261207-070)", () => {
    const host = makeHost();
    const root = { id: "r1", rootId: "r1", ...inLaunch("nimbus"), status: "running", executions: 1 };
    expect(host.coordinatorValidate(root)).toBeUndefined();
    // Open: the other person's bot, in this group, on this thread.
    expect(host.coordinatorValidate(child("c-orion", inLaunch("orion")), root)).toBeUndefined();
    // Open: the same person's other bot, once it is a member, result in the group.
    rooms.launch.memberIds = ["nimbus", "helper", "orion"];
    expect(host.coordinatorValidate(child("c-helper-in", inLaunch("helper")), root)).toBeUndefined();
    rooms.launch.memberIds = launchMembers;
    // A one-way notice that already started in the group is not taken back.
    const notice = { id: "c-one", rootId: "r1", parentId: "r1", ...inLaunch("orion"), oneWay: true, status: "running", executions: 1 };
    expect(host.coordinatorValidate(notice, root)).toBeUndefined();

    // Direct thread, including the same person's other bot and the other person's own thread.
    expect(host.coordinatorValidate(child("c-helper", { threadId: "t-helper", botId: "helper" }), root)).toBe(ROUTE_REFUSAL.otherPersonBot);
    expect(host.coordinatorValidate(child("c-orion-dm", { threadId: "t-orion", botId: "orion" }), root)).toBe(ROUTE_REFUSAL.otherPersonBot);
    // Another room, one person's or both.
    expect(host.coordinatorValidate(child("c-side", { groupId: "side", threadId: "t-side", botId: "helper" }), root)).toBe(ROUTE_REFUSAL.otherPersonBot);
    expect(host.coordinatorValidate(child("c-joint", { groupId: "joint", threadId: "t-joint", botId: "orion" }), root)).toBe(ROUTE_REFUSAL.otherPersonRoom);
    // A bot that is not a member of this group.
    expect(host.coordinatorValidate(child("c-seat", inLaunch("helper")), root)).toBe(ROUTE_REFUSAL.seatGone);
    // A confidential thread.
    secretThreads.add("t-secret");
    expect(host.coordinatorValidate(child("c-secret", { threadId: "t-secret", botId: "orion" }), root)).toBe(ROUTE_REFUSAL.confidential);
    // From a group of one person into the shared group: still refused.
    const own = { id: "r2", rootId: "r2", groupId: "mine", threadId: "t-mine", botId: "nimbus", status: "running", executions: 1 };
    const into = { id: "c-into", rootId: "r2", parentId: "r2", ...inLaunch("orion"), status: "queued", executions: 0 };
    expect(host.coordinatorValidate(into, own)).toBe(ROUTE_REFUSAL.otherPersonRoom);
    // Work between Ada's bots in a group of hers alone stays open.
    const sameRoom = { id: "c3", rootId: "r2", parentId: "r2", groupId: "mine", threadId: "t-mine", botId: "helper", status: "queued", executions: 0 };
    expect(host.coordinatorValidate(sameRoom, own)).toBeUndefined();
  });

  it("an explicit peers list still narrows reach inside the group", () => {
    const host = makeHost();
    bots.nimbus.peers = ["helper"];
    const root = { id: "r1", rootId: "r1", ...inLaunch("nimbus"), status: "running", executions: 1 };
    expect(host.coordinatorValidate(child("c-orion", inLaunch("orion")), root)).toBe(ROUTE_REFUSAL.notPeer);
  });

  it("a root still ends with its place: the bot, the room's thread, its seat", () => {
    const host = makeHost();
    expect(host.roomRootProblem({ groupId: "launch", threadId: "t-gone", botId: "nimbus" })).toBe(ROUTE_REFUSAL.roomTaskGone);
    expect(host.roomRootProblem(inLaunch("helper"))).toBe(ROUTE_REFUSAL.seatGone);
    expect(host.roomRootProblem(inLaunch("nobody"))).toBe(ROUTE_REFUSAL.botGone);
    expect(host.roomRootProblem({ threadId: "t-nimbus", botId: "nimbus" })).toBeUndefined();
    expect(host.roomRootProblem({ threadId: "t-other", botId: "nimbus" })).toBe(ROUTE_REFUSAL.botTaskGone);
  });
});

describe("who pays and where a handed turn runs (D-20261207-070)", () => {
  // The hand-off is a room turn of the recipient (runGroupMemberTurn with
  // that bot). The payer and the environment are the ones that turn already
  // uses: the recipient's owner when the bot's "who pays" is the owner, else
  // the person who wrote; the environment is that speaker's, the same as a
  // mention of this bot in the group. The sender's bot is not the turn.
  const speaker = { origin: "person" as const, principalId: "ada", groupId: "launch" };

  it("the recipient's owner pays when that bot's rule says the owner pays", () => {
    const paid = turnPayer({ speaker, owner: { principalId: "ben" }, payerMode: "owner" });
    expect(paid.principalId).toBe("ben");
    expect(paid.ownerPays).toBe(true);
    const sender = turnPayer({ speaker, owner: { principalId: "ada" }, payerMode: "owner" });
    expect(sender.principalId).toBe("ada");
  });

  it("otherwise the person who wrote pays, and the environment is that person's, for this bot as for a mention", () => {
    expect(turnPayer({ speaker, owner: { principalId: "ben" }, payerMode: "speaker" }).principalId).toBe("ada");
    expect(sandboxPrincipalForTurn({
      botOwnerPrincipalId: "ben",
      routine: false,
      speakerPrincipalId: "ada",
      roomCreatorPrincipalId: "ada",
    })).toBe("ada");
    expect(sandboxPrincipalForTurn({
      botOwnerPrincipalId: "ben",
      routine: true,
      speakerPrincipalId: "ada",
      roomCreatorPrincipalId: "ada",
    })).toBe("ben");
  });
});
