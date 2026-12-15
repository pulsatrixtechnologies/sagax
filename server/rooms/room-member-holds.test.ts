import { describe, expect, it } from "vitest";

import { roomResponders, type BotRecord, type GroupRecord, type Store } from "../store.ts";
import { applyRoomHoldsFromMessage, roomHeld } from "./room-member-holds.ts";

// Refs #5722: a stop reads a department tag the way the room routes it
// (server/room-holds.ts: never re-dispatch a bot the person just told to stop).
// Two people who each have a team called Sales share this room (#2045).
const bots = [
  { id: "ana-1", name: "Atlas", section: "Sales", sectionId: "sec_ana", ownerUserId: "ana" },
  { id: "ana-2", name: "Aster", section: "Sales", sectionId: "sec_ana", ownerUserId: "ana" },
  { id: "ana-3", name: "Juniper", section: "Support", sectionId: "sec_ana_support", ownerUserId: "ana" },
  { id: "ben-1", name: "Birch", section: "Sales", sectionId: "sec_ben", ownerUserId: "ben" },
] as unknown as BotRecord[];

function room() {
  let group = { id: "room", name: "Room", dm: false, memberIds: bots.map((bot) => bot.id), holds: {} } as unknown as GroupRecord;
  const interrupted: string[] = [];
  const store = {
    group: (id: string) => (id === group.id ? group : null),
    bot: (id: string) => bots.find((bot) => bot.id === id) ?? null,
    patchGroup: (_id: string, patch: Partial<GroupRecord>) => {
      group = { ...group, ...patch };
      return group;
    },
  } as unknown as Store;
  const writtenBy = (owner: string) => (bot: BotRecord) => bot.ownerUserId === owner;
  const send = (text: string, owner: string) => applyRoomHoldsFromMessage(store, "room", text, (_groupId, botId) => interrupted.push(botId), writtenBy(owner));
  const held = () => bots.filter((bot) => roomHeld(store.group("room"), bot.id)).map((bot) => bot.id);
  // What startGroupTurn starts for that line: its responders, less every held member.
  const turns = (text: string, owner: string) =>
    roomResponders(text, bots, { kind: "mentions" }, writtenBy(owner)).filter((bot) => !roomHeld(store.group("room"), bot.id)).map((bot) => bot.id);
  return { send, held, turns, interrupted };
}

describe("a stop that tags a department", () => {
  it("holds every member of the writer's own team, and none of them takes a turn on that line", () => {
    const { send, held, turns, interrupted } = room();
    send("stop @Sales", "ana");
    expect(held()).toEqual(["ana-1", "ana-2"]);
    expect(interrupted).toEqual(["ana-1", "ana-2"]);
    expect(turns("stop @Sales", "ana")).toEqual([]);
  });

  it("brings them back on a plain @Sales, the way a bot's own mention does", () => {
    const { send, held, turns } = room();
    send("stop @Sales", "ana");
    send("@Sales where are we?", "ana");
    expect(held()).toEqual([]);
    expect(turns("@Sales where are we?", "ana")).toEqual(["ana-1", "ana-2"]);
  });

  it("never holds or releases another person's team of the same name", () => {
    const { send, held } = room();
    send("stop @Sales", "ben");
    expect(held()).toEqual(["ben-1"]);
    send("@Sales go on", "ana");
    expect(held()).toEqual(["ben-1"]);
    send("@Sales go on", "ben");
    expect(held()).toEqual([]);
  });
});
