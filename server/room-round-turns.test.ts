import { describe, expect, it } from "vitest";
import { DEFAULT_ROOM_AUTOMATIC_REPLIES } from "../shared/room-reply-limit.ts";
import { noteGroupTurn, takeRoomReply, turnsSince } from "./room-round-turns.ts";

describe("room round turns", () => {
  it("counts turns per bot since a snapshot, so a repeat mention is answered once per reply", () => {
    const spoken = new Set<string>();
    noteGroupTurn(spoken, "atlas");
    noteGroupTurn(spoken, "juniper");
    const since = turnsSince(spoken);
    expect(since("atlas")).toBe(0);
    noteGroupTurn(spoken, "atlas");
    expect(since("atlas")).toBe(1);
    expect(since("juniper")).toBe(0);
    expect(spoken.has("atlas")).toBe(true);
  });
});

it("shares automatic replies across sibling and nested mentions but not messages", () => {
  const round = new Set<string>();
  const branch = () => takeRoomReply(round, 2);
  expect([branch(), branch(), branch(), branch()]).toEqual(["allow", "allow", "report", "stop"]);
  expect(takeRoomReply(new Set(), 2)).toBe("allow");
});

it("allows twelve automatic replies by default even when the same bot answers twice", () => {
  const spoken = new Set<string>();
  noteGroupTurn(spoken, "atlas");
  for (let i = 0; i < 12; i++) {
    expect(takeRoomReply(spoken, DEFAULT_ROOM_AUTOMATIC_REPLIES)).toBe("allow");
    noteGroupTurn(spoken, "juniper");
  }
  expect(takeRoomReply(spoken, DEFAULT_ROOM_AUTOMATIC_REPLIES)).toBe("report");
});
