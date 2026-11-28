import { describe, expect, it } from "vitest";
import { autoRoomDefault, roomTurnMembers } from "./room-routing-members.ts";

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
