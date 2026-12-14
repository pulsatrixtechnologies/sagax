// The upkeep deps of lot 4, built from the host (server/index-leaves/ wires
// them): a finished call's commitments wait, and the next capture of that
// bot's own person's conversation reads them once. The deps the upkeep reads
// (records, remember, callPromises) exist and behave as it expects.
import { describe, expect, it } from "vitest";

import type { CallResultBody } from "../bots/telephony-event.ts";
import type { CaptureBatch } from "../memory/memory-capture.ts";
import { buildCaptureCallDeps, type CapturedCallHost } from "./memoryCaptureCallPromises.ts";

const CALL: CallResultBody = {
  ref: "call_0123456789abcdef",
  callSid: "CA0123456789abcdef0123456789ab",
  outcome: "completed",
  endedBy: "goal",
  durationSec: 120,
  points: [],
  commitments: ["Send the revised quote by 2026-12-20"],
};

const calls = (): CapturedCallHost => ({
  localPrincipal: () => "local-user",
  bot: (id) => (id === "bot-1" ? { id: "bot-1", ownerUserId: "local-user" } : undefined),
  confidential: () => false,
  ownerPrincipal: () => "local-user",
  displayName: (principal) => (principal === "someone-else" ? "Sam Lee" : "the Person"),
  profileName: () => undefined,
  day: () => "2026-12-13",
  now: () => 1_734_096_000_000,
});

/** A host where one member of a server several people use owns the bot, and
 * the waiting conversation is a thread that member opened with it. */
const memberHost = (): CapturedCallHost => ({
  ...calls(),
  localPrincipal: () => "operator-user",
  bot: (id) => (id === "bot-1" ? { id: "bot-1", ownerUserId: "pr-ada" } : undefined),
  ownerPrincipal: (threadId) => (threadId === "chat-with-bob" ? "pr-bob" : "pr-ada"),
});

const records = () => null;
const batch = { botId: "bot-1", threadId: "chat-1", turns: [] } as unknown as CaptureBatch;

describe("the lot 4 upkeep deps", () => {
  it("the deps the upkeep reads exist: records, remember, callPromises", () => {
    const deps = buildCaptureCallDeps(records, calls());
    expect(typeof deps.records).toBe("function");
    expect(typeof deps.remember).toBe("function");
    expect(typeof deps.callPromises).toBe("function");
    // the records dep is the one the wiring built, called as it is
    let asked = "";
    const mine = (botId: string) => { asked = botId; return null; };
    expect(buildCaptureCallDeps(mine, calls()).records("bot-1")).toBeNull();
    expect(asked).toBe("bot-1");
  });

  it("remember files a finished call's commitments, and the next capture of its person's conversation reads them once", () => {
    const deps = buildCaptureCallDeps(records, calls());
    deps.remember("local-user", CALL);
    const taken = deps.callPromises([batch]);
    expect(taken).toHaveLength(1);
    expect(taken[0]!.threadId).toBe("chat-1");
    expect(taken[0]!.promises[0]!.text).toContain("revised quote");
    expect(taken[0]!.promises[0]!.due).toBe("2026-12-20");
    // and it is taken once
    expect(deps.callPromises([batch])).toEqual([]);
  });

  it("a call of another person is named by their own, never by their id", () => {
    const deps = buildCaptureCallDeps(records, calls());
    deps.remember("someone-else", CALL);
    const taken = deps.callPromises([batch]);
    expect(taken).toHaveLength(1);
    expect(taken[0]!.promises[0]!.owed).toBe("Sam Lee");
    expect(taken[0]!.promises[0]!.owed).not.toContain("someone-else");
  });

  it("a call of a member's bot becomes promises only in a conversation that member owns", () => {
    const deps = buildCaptureCallDeps(records, memberHost());
    deps.remember("pr-ada", CALL);
    // a thread another member opened with that bot: no promise there
    const theirs = deps.callPromises([{ botId: "bot-1", threadId: "chat-with-bob", turns: [] } as unknown as CaptureBatch]);
    expect(theirs).toEqual([]);
    // the member's own conversation takes them, in their own name
    const mine = deps.callPromises([{ botId: "bot-1", threadId: "chat-1", turns: [] } as unknown as CaptureBatch]);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.promises[0]!.owed).not.toContain("pr-ada");
  });

  it("a call with no commitments is not remembered", () => {
    const deps = buildCaptureCallDeps(records, calls());
    deps.remember("local-user", { ...CALL, commitments: [] });
    expect(deps.callPromises([batch])).toEqual([]);
  });
});