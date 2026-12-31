import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { PendingErasures } from "../people/account-erasure-pending.ts";
import { createCoordinatorValidate } from "./coordinatorValidate.ts";

const DATA_DIR = mkdtempSync(join(tmpdir(), "validate-gone-"));
afterAll(() => rmSync(DATA_DIR, { recursive: true, force: true }));

/** Started at 100. "gone" is erased, "leaving" is being erased, "here" stays. */
function validate(node: Record<string, unknown>, people: { root?: Record<string, unknown>; speaker?: string; asked?: string; lastLine?: string }) {
  new PendingErasures(DATA_DIR).remember("leaving", { ownedBotIds: [], botIds: [], threadIds: [], browserProfileIds: [], threads: [] });
  const host = {
    DATA_DIR, SERVER_STARTED_AT: 100, IDENTITY: { kind: "perspicax" },
    principals: { byId: (id: string) => ({ id, ...(id === "gone" ? { erasedAt: 90 } : {}) }) },
    coordinator: { node: () => people.root },
    joinPerson: () => undefined,
    turnSpeakers: new Map(people.speaker ? [["t1", { origin: "person", principalId: people.speaker }]] : []),
    store: {
      bot: () => undefined,
      messageById: () => (people.asked ? { role: "user", sender: { id: people.asked } } : null),
      activePath: () => (people.lastLine ? [{ role: "user", sender: { id: people.lastLine } }] : []),
    },
    roomHandoffProblem: () => undefined, roomRootProblem: () => undefined, peerReviews: new Map(),
  };
  return createCoordinatorValidate(() => host)({ id: "n1", rootId: "n1", threadId: "t1", botId: "b1", status: "queued", createdAt: 50, ...node });
}

describe("work of before this start, for a person whose account is gone", () => {
  it("is refused in a conversation, in a room and for a teammate's part of it", () => {
    expect(validate({}, { speaker: "gone" })).toBe(ROUTE_REFUSAL.sourceGone);
    expect(validate({ status: "resume" }, { speaker: "leaving" })).toBe(ROUTE_REFUSAL.sourceGone);
    expect(validate({ groupId: "g1", request: "m1" }, { asked: "gone", lastLine: "here" })).toBe(ROUTE_REFUSAL.sourceGone);
    expect(validate({ groupId: "g1" }, { lastLine: "gone" })).toBe(ROUTE_REFUSAL.sourceGone);
    const root = { id: "r1", rootId: "r1", threadId: "t1", botId: "b2", createdAt: 40 };
    expect(validate({ parentId: "r1", rootId: "r1", threadId: "t9" }, { root, speaker: "gone" })).toBe(ROUTE_REFUSAL.sourceGone);
  });

  it("goes on for a person who is here, and is not judged once it runs or when this start opened it", () => {
    expect(validate({}, { speaker: "here" })).toBeUndefined();
    expect(validate({ groupId: "g1", request: "m1" }, { asked: "here", lastLine: "here" })).toBeUndefined();
    expect(validate({ status: "running" }, { speaker: "gone" })).toBeUndefined();
    expect(validate({ groupId: "g1", request: "m1", status: "running" }, { asked: "gone" })).toBeUndefined();
    expect(validate({ createdAt: 150 }, { speaker: "gone" })).toBeUndefined();
  });

  it("in a room, follows who asked and not who wrote last, before this start or since", () => {
    const root = { id: "r1", rootId: "r1", threadId: "t1", botId: "b2", createdAt: 40 };
    for (const createdAt of [50, 150]) {
      expect(validate({ createdAt, groupId: "g1", request: "m1" }, { asked: "here", lastLine: "gone" })).toBeUndefined();
      expect(validate({ createdAt, groupId: "g1", askedIn: "m1" }, { asked: "gone", lastLine: "here" })).toBe(ROUTE_REFUSAL.sourceGone);
      // handed in from a conversation with one bot
      const handed = { createdAt, parentId: "r1", rootId: "r1", threadId: "t9", groupId: "g1" };
      expect(validate(handed, { root: { ...root, createdAt }, speaker: "here", lastLine: "gone" })).toBeUndefined();
      expect(validate(handed, { root: { ...root, createdAt }, speaker: "gone", lastLine: "here" })).toBe(ROUTE_REFUSAL.sourceGone);
    }
  });
});
