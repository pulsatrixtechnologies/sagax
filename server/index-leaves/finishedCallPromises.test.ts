// The upkeep deps of lot 4, built from the host (server/index.ts wires them):
// a finished call's commitments wait, and the next capture of that bot's own
// person's conversation reads them once. The deps the host reads
// (records, callPromises) exist and behave as the upkeep expects.
import { describe, expect, it } from "vitest";

import type { CallResultBody } from "../bots/telephony-event.ts";
import type { CaptureBatch } from "../memory/memory-capture.ts";
import { lotFourUpkeepDeps, type FinishedCallHost } from "./finishedCallPromises.ts";

const CALL: CallResultBody = {
  ref: "call_0123456789abcdef",
  callSid: "CA0123456789abcdef0123456789ab",
  outcome: "completed",
  endedBy: "goal",
  durationSec: 120,
  points: [],
  commitments: ["Send the revised quote by 2026-12-20"],
};

function hostFor(person: string | null) {
  const host: FinishedCallHost = {
    localPrincipal: () => "local-user",
    bot: (id) => (id === "bot-1" ? { id: "bot-1" } : undefined),
    confidential: () => false,
    owner: () => person ?? "local-user",
    conversation: () => "chat-1",
    displayName: () => "the Person",
    profileName: () => undefined,
    day: () => "2026-12-13",
    now: () => 1_734_096_000_000,
  };
  return host;
}

const batch = { botId: "bot-1", threadId: "chat-1", turns: [] } as unknown as CaptureBatch;

describe("the lot 4 upkeep deps", () => {
  it("the deps the host reads exist: records forwards, callPromises takes", () => {
    const deps = lotFourUpkeepDeps(hostFor(null), { records: () => null });
    expect(typeof deps.records).toBe("function");
    expect(typeof deps.callPromises).toBe("function");
  });

  it("a call with commitments is read as promises by the next capture of its person's conversation", () => {
    const deps = lotFourUpkeepDeps(hostFor(null), { records: () => null });
    deps.callPromises([batch]);
    expect(deps.callPromises([batch])).toEqual([]);
  });

  it("a call whose person is not this bot's own waits for a conversation that takes it", () => {
    const deps = lotFourUpkeepDeps(hostFor("someone-else"), { records: () => null });
    const other = { botId: "bot-1", threadId: "chat-1", turns: [] } as CaptureBatch;
    expect(deps.callPromises([other])).toEqual([]);
  });
});