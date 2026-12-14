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
  bot: (id) => (id === "bot-1" || id === "bot-2" ? { id } : undefined),
  confidential: () => false,
  ownerPrincipal: () => "local-user",
  displayName: (principal) => (principal === "someone-else" ? "Sam Lee" : "the Person"),
  profileName: () => undefined,
  day: () => "2026-12-13",
  now: () => 1_734_096_000_000,
});

/** A server several people use: Ada's and Bob's conversations, each with
 * their own bot, and one Bob opened with Ada's bot. */
const sharedHost = (): CapturedCallHost => ({
  ...calls(),
  localPrincipal: () => "operator-user",
  ownerPrincipal: (threadId) => (threadId.includes("bob") ? "pr-bob" : "pr-ada"),
  displayName: (principal) => (principal === "pr-ada" ? "Ada" : principal === "pr-bob" ? "Bob" : ""),
});
const on = (botId: string, threadId: string) => ({ botId, threadId, turns: [] }) as unknown as CaptureBatch;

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
    const mine = (botId: string, threadId: string) => { asked = `${botId} ${threadId}`; return null; };
    expect(buildCaptureCallDeps(mine, calls()).records("bot-1", "chat-1")).toBeNull();
    expect(asked).toBe("bot-1 chat-1");
  });

  it("remember files a finished call's commitments, and the next capture of its person's conversation reads them once", () => {
    const deps = buildCaptureCallDeps(records, calls());
    deps.remember("local-user", CALL, "bot-1");
    const taken = deps.callPromises([batch]);
    expect(taken).toHaveLength(1);
    expect(taken[0]!.threadId).toBe("chat-1");
    expect(taken[0]!.promises[0]!.text).toContain("revised quote");
    expect(taken[0]!.promises[0]!.due).toBe("2026-12-20");
    // and it is taken once
    expect(deps.callPromises([batch])).toEqual([]);
  });

  it("one person's call never becomes promises in another person's conversation, nor in another bot's", () => {
    const deps = buildCaptureCallDeps(records, sharedHost());
    deps.remember("pr-ada", CALL, "bot-1");
    // Bob's own conversation with his bot, and the one he opened with Ada's
    // bot: neither takes Ada's call
    expect(deps.callPromises([on("bot-2", "chat-bob"), on("bot-1", "chat-with-bob")])).toEqual([]);
    // Ada's conversation with another of her bots does not take it either
    expect(deps.callPromises([on("bot-2", "chat-ada")])).toEqual([]);
    // the bot that made the call, in her own conversation, takes it once, in
    // her name, never her id
    const mine = deps.callPromises([on("bot-1", "chat-ada")]);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.threadId).toBe("chat-ada");
    expect(mine[0]!.promises[0]!.owed).toBe("Ada");
    expect(deps.callPromises([on("bot-1", "chat-ada")])).toEqual([]);
  });

  it("a call with no commitments is not remembered", () => {
    const deps = buildCaptureCallDeps(records, calls());
    deps.remember("local-user", { ...CALL, commitments: [] }, "bot-1");
    expect(deps.callPromises([batch])).toEqual([]);
  });
});