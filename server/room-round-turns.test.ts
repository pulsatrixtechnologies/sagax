import { describe, expect, it } from "vitest";
import { DEFAULT_ROOM_AUTOMATIC_REPLIES } from "../shared/room-reply-limit.ts";
import { noteGroupTurn, roomReplyBudget, turnsSince } from "./room-round-turns.ts";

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

it("shares automatic replies across sibling and nested mentions but not messages", async () => {
  const round = new Set<string>();
  const branch = () => roomReplyBudget(round, 2).beforeTurn();
  expect([await branch(), await branch(), await branch(), await branch()]).toEqual(["allow", "allow", "report", "stop"]);
  expect(await roomReplyBudget(new Set(), 2).beforeTurn()).toBe("allow");
});

it("allows twelve automatic replies by default even when the same bot answers twice", async () => {
  const spoken = new Set<string>();
  noteGroupTurn(spoken, "atlas");
  for (let i = 0; i < 12; i++) {
    expect(await roomReplyBudget(spoken, DEFAULT_ROOM_AUTOMATIC_REPLIES).beforeTurn()).toBe("allow");
    noteGroupTurn(spoken, "juniper");
  }
  expect(await roomReplyBudget(spoken, DEFAULT_ROOM_AUTOMATIC_REPLIES).beforeTurn()).toBe("report");
});

it("skips a busy wait at the limit and never spends a reply on a skipped turn", async () => {
  const spoken = new Set<string>();
  const budget = roomReplyBudget(spoken, 1);
  expect(await budget.beforeTurn(async () => "skip")).toBe("skip");
  expect(await budget.beforeTurn(async () => "run")).toBe("allow");
  const busy = async (): Promise<"run"> => { throw Error("should not wait"); };
  expect(await roomReplyBudget(spoken, 9).beforeTurn(busy)).toBe("report");
  expect(await budget.beforeTurn(busy)).toBe("stop");
  expect(budget.limit).toBe(1);
});
