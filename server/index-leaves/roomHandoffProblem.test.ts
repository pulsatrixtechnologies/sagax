// M-20261207-060: the runtime checks every live row each tick. A bot's own
// turn in a group two people made together (a root) answers to the room's
// rule only: the bot, the room's thread, its seat. Work one bot hands another
// keeps the rule that keeps two people's bots apart.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { setSameOwner } from "../peers/peer-roster.ts";
import { createCoordinatorValidate } from "./coordinatorValidate.ts";
import { createRoomHandoffProblem, createRoomRootProblem } from "./roomHandoffProblem.ts";

type Bot = { id: string; name: string; owner: string; hidden?: boolean; section?: string };
type Room = { id: string; threadId: string; memberIds: string[]; dm?: boolean };

const bots: Record<string, Bot> = {
  nimbus: { id: "nimbus", name: "Nimbus", owner: "ada" },
  helper: { id: "helper", name: "Nimbus Helper", owner: "ada" },
  orion: { id: "orion", name: "Orion", owner: "ben" },
};
const rooms: Record<string, Room> = {
  // a group Ada and Ben made together, each with a bot in it
  launch: { id: "launch", threadId: "t-launch", memberIds: ["nimbus", "orion"] },
  // a group of Ada's bots only
  mine: { id: "mine", threadId: "t-mine", memberIds: ["nimbus", "helper"] },
};

function makeHost() {
  const store = {
    bot: (id: string) => bots[id],
    group: (id: string) => rooms[id],
    groupTaskByThread: (groupId: string, threadId: string) => rooms[groupId]?.threadId === threadId ? { threadId } : undefined,
    taskByThread: (botId: string, threadId: string) => threadId === `t-${botId}` ? { threadId } : undefined,
    isConfidentialThread: () => false,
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

describe("a bot's own turn in a group two people made (M-20261207-060)", () => {
  beforeEach(() => setSameOwner((a, b) => (a as unknown as Bot).owner === (b as unknown as Bot).owner));
  afterEach(() => setSameOwner(null));

  it("the root rule admits it; the hand-off rule still sees another person's bot in the room", () => {
    const host = makeHost();
    expect(host.roomRootProblem(inLaunch("nimbus"))).toBeUndefined();
    expect(host.roomHandoffProblem(inLaunch("nimbus"))).toBe(ROUTE_REFUSAL.otherPersonRoom);
  });

  it("the runtime's check of a root is the root rule; of a hand-off, the hand-off rule", () => {
    const host = makeHost();
    const root = { id: "r1", rootId: "r1", ...inLaunch("nimbus"), status: "running", executions: 1 };
    expect(host.coordinatorValidate(root)).toBeUndefined();
    // Ada's bot hands work, from the group, to her own other bot or to Ben's: refused
    const toHelper = { id: "c1", rootId: "r1", parentId: "r1", threadId: "t-helper", botId: "helper", status: "queued", executions: 0 };
    expect(host.coordinatorValidate(toHelper, root)).toBe(ROUTE_REFUSAL.otherPersonBot);
    const toOrion = { id: "c2", rootId: "r1", parentId: "r1", ...inLaunch("orion"), status: "queued", executions: 0 };
    expect(host.coordinatorValidate(toOrion, root)).toBe(ROUTE_REFUSAL.otherPersonRoom);
    // work between Ada's bots in a group of hers alone stays open
    const own = { id: "r2", rootId: "r2", groupId: "mine", threadId: "t-mine", botId: "nimbus", status: "running", executions: 1 };
    const sameRoom = { id: "c3", rootId: "r2", parentId: "r2", groupId: "mine", threadId: "t-mine", botId: "helper", status: "queued", executions: 0 };
    expect(host.coordinatorValidate(sameRoom, own)).toBeUndefined();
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
