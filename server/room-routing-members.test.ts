import { describe, expect, it } from "vitest";
import { autoReplyBot, autoRoomDefault, lastAddressedBot, roomTurnMembers } from "./room-routing-members.ts";
import { roomResponders } from "./store.ts";

describe("autoRoomDefault", () => {
  const members = [{ id: "atlas" }, { id: "juniper" }, { id: "boreal" }];

  it("routes a quoted reply to that bot in an Auto room", () => {
    expect(autoRoomDefault({ kind: "auto", fallbackBotId: "boreal" }, members, { id: "atlas" }))
      .toEqual({ kind: "member", botId: "atlas" });
  });

  it("keeps a fixed lead unchanged", () => {
    expect(autoRoomDefault({ kind: "member", botId: "juniper" }, members, { id: "atlas" }))
      .toEqual({ kind: "member", botId: "juniper" });
  });

  it("falls back to the configured Auto fallback, then the first routable member", () => {
    expect(autoRoomDefault({ kind: "auto", fallbackBotId: "boreal" }, members))
      .toEqual({ kind: "member", botId: "boreal" });
    expect(autoRoomDefault({ kind: "auto", fallbackBotId: "gone" }, members))
      .toEqual({ kind: "member", botId: "atlas" });
  });
});

describe("roomTurnMembers", () => {
  it("filters hidden, room-held and bot-held members", () => {
    const members = [
      { id: "a" },
      { id: "b", hidden: true },
      { id: "c" },
      { id: "d" },
    ];
    const result = roomTurnMembers(
      members,
      (member) => member.id === "c",
      (member) => member.id === "d",
    );
    expect(result.availableMembers.map((m) => m.id)).toEqual(["a", "c", "d"]);
    expect(result.goalMembers.map((m) => m.id)).toEqual(["a", "d"]);
    expect(result.routableMembers.map((m) => m.id)).toEqual(["a"]);
  });
});

// upstream #8737: on Auto, a follow-up in a room thread went to whichever bot spoke last, so a teammate the named bot
// handed work to took the thread over.
describe("the bot the person named keeps a room thread on Auto", () => {
  const members = [{ id: "atlas", name: "Atlas" }, { id: "juniper", name: "Juniper" }];
  const named = (text: string) => roomResponders(text, members, { kind: "mentions" });
  const user = (text: string) => ({ role: "user", kind: "text", text });
  const bot = (text: string, botId: string) => ({ role: "bot", kind: "text", text, from: { botId } });

  it("goes back to the bot the person last named alone, not to the one that spoke last", () => {
    // Atlas handed work to Juniper, which spoke last: a follow-up naming no one still goes to Atlas.
    expect(lastAddressedBot([user("@Atlas plan the release"), bot("asking @Juniper", "atlas"), bot("done", "juniper")], members, named)?.id).toBe("atlas");
    expect(lastAddressedBot([user("@Atlas plan"), bot("on it", "atlas"), user("and the map?")], members, named)?.id).toBe("atlas");
  });

  it("moves when the person names another, and stays Auto when they named several or no one", () => {
    expect(lastAddressedBot([user("@Atlas plan"), user("@Juniper take the map")], members, named)?.id).toBe("juniper");
    expect(lastAddressedBot([user("@Atlas plan"), user("@Atlas @Juniper both look")], members, named)).toBeUndefined();
    expect(lastAddressedBot([user("@Atlas plan"), user("@everyone look")], members, named)).toBeUndefined();
    expect(lastAddressedBot([user("plan the release"), bot("on it", "atlas")], members, named)).toBeUndefined();
  });

  it("never picks a bot no one can route to now", () => {
    expect(lastAddressedBot([user("@Atlas plan")], [members[1]!], named)).toBeUndefined();
  });

  it("applies in a room thread that is not the room's current one, after a quoted bot, and never to a quoted person", () => {
    const history = () => [user("@Atlas plan the release"), bot("asking @Juniper", "atlas"), bot("done", "juniper")];
    const input = { history, routableMembers: members, named };
    expect(autoReplyBot({ ...input, currentThread: false })?.id).toBe("atlas");
    // The room's current thread stays with Auto's own choice.
    expect(autoReplyBot({ ...input, currentThread: true })).toBeUndefined();
    // A reply that quotes a bot goes to that bot, in any thread.
    expect(autoReplyBot({ ...input, currentThread: false, replyTo: { role: "bot", from: { botId: "juniper" } } })?.id).toBe("juniper");
    expect(autoReplyBot({ ...input, currentThread: true, replyTo: { role: "bot", from: { botId: "juniper" } } })?.id).toBe("juniper");
    // A reply that quotes a person's line names no bot: Auto decides.
    expect(autoReplyBot({ ...input, currentThread: false, replyTo: { role: "user" } })).toBeUndefined();
  });
});
