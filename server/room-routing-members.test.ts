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

// On Auto, a follow-up in a room thread went to whichever bot spoke last, so a teammate the named bot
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

// Refs #5722: a department tag (a bot's sidebar section) reaches every member filed under it.
describe("a department tag in a room", () => {
  const members = [
    { id: "atlas", name: "Atlas", section: "Sales" },
    { id: "juniper", name: "Juniper", section: "Support" },
    { id: "boreal", name: "Boreal", section: " sales " },
    { id: "kept", name: "Kept", section: "Sales", hidden: true },
    { id: "loose", name: "Loose" },
  ];
  const mentionsOnly = { kind: "mentions" } as const;
  // One person's room: the writer owns every bot in it (the two-person case is below).
  const writerOwnsAll = () => true;
  const ids = (text: string, roster = members) => roomResponders(text, roster, mentionsOnly, writerOwnsAll).map((member) => member.id);

  it("reaches every visible member of that department, in any case, before the room's lead", () => {
    expect(ids("@sales the quarter is closed")).toEqual(["atlas", "boreal"]);
    expect(ids("**@SALES** look")).toEqual(["atlas", "boreal"]);
    expect(roomResponders("@Support hi", members, { kind: "member", botId: "atlas" }, writerOwnsAll).map((member) => member.id)).toEqual(["juniper"]);
  });

  it("adds the department to the bots the message names, once each, never from a longer word, an address or a bot's own name", () => {
    expect(ids("@Juniper and @Sales")).toEqual(["juniper", "atlas", "boreal"]);
    expect(ids("@Atlas with @Sales")).toEqual(["atlas", "boreal"]);
    expect(ids("@Juniper, @Salesforce sync, write to team@sales.example")).toEqual(["juniper"]);
    const named = [...members, { id: "sales-bot", name: "Sales", section: "Support" }];
    expect(ids("@Sales hello", named)).toEqual(["sales-bot"]);
  });

  // #2045: a team is one person's. Two people who each have a team called
  // Sales share this room; one person's @Sales never starts the other's bots.
  it("reaches only the writer's own team when another person has a team of the same name", () => {
    const shared = [
      { id: "ana-1", name: "Atlas", section: "Sales", sectionId: "sec_ana", ownerUserId: "ana" },
      { id: "ben-1", name: "Birch", section: "Sales", sectionId: "sec_ben", ownerUserId: "ben" },
      { id: "ana-2", name: "Aster", section: "sales", sectionId: "sec_ana", ownerUserId: "ana" },
    ];
    const writtenBy = (owner: string) => (member: { ownerUserId?: string }) => member.ownerUserId === owner;
    const reached = (text: string, owner: string) => roomResponders(text, shared, mentionsOnly, writtenBy(owner)).map((member) => member.id);
    expect(reached("@Sales the quarter", "ana")).toEqual(["ana-1", "ana-2"]);
    expect(reached("@Sales the quarter", "ben")).toEqual(["ben-1"]);
    // a writer with no team of that name reaches nobody, and an unknown writer no team at all
    expect(reached("@Sales the quarter", "cy")).toEqual([]);
    expect(roomResponders("@Sales the quarter", shared, mentionsOnly)).toEqual([]);
    // a bot named outright is still reached, whoever owns it
    expect(reached("@Birch and @Sales", "ana")).toEqual(["ben-1", "ana-1", "ana-2"]);
  });
});
