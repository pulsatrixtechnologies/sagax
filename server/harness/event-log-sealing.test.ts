// A conversation's event log keeps its own storage declaration (its key, its
// clear fields) with every other sealed log of the server loaded beside it,
// and a log written under another declaration stays readable, then takes the
// conversation's (server/encryption/content-at-rest.ts).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readToolRuns } from "../activity/activity.ts";
import { DATA_DIR, EVENTS_DIR } from "../config.ts";
import { LogReader, registerSealedLog, resetAtRestState, runAtRestMigration, sealingKey, setAtRestGrace } from "../encryption/content-at-rest.ts";
import { parseBlockLine, sealBlock } from "../encryption/content-file-crypto.ts";
import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { eventLogSessionIds } from "../engines/engine-transcripts.ts";
import { closeMessageDb, configureContentEncryption, eraseContentOwner } from "../messages/message-db.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { EventBus } from "./bus.ts";
// the store of the product rows, loaded after the bus as the server does
import "../insights/events-store.ts";

let owners: Record<string, { owner: string; confidential: boolean }> = {};
const base = { provider: "claudeAgent", providerInstanceId: "claude", threadId: "t1", turnId: "u1" } as const;
const events = [
  { ...base, eventId: "e1", type: "session.started", createdAt: "2026-12-24T12:00:00.000Z", sessionId: "11111111-2222-4333-8444-555555555555" },
  { ...base, eventId: "e2", type: "item.started", createdAt: "2026-12-24T12:00:01.000Z", itemType: "tool", itemId: "i1", title: "Bash" },
  { ...base, eventId: "e3", type: "item.completed", createdAt: "2026-12-24T12:00:02.000Z", itemType: "tool", itemId: "i1", ok: true },
  { ...base, eventId: "e4", type: "content.delta", createdAt: "2026-12-24T12:00:03.000Z", itemId: "i2", streamKind: "assistant_text", delta: "harbor" },
] as unknown as RuntimeEvent[];
const file = join(EVENTS_DIR, "t1.ndjson");
const physical = () => readFileSync(file, "utf8").split("\n").filter(Boolean);
const blocks = () => physical().map((line) => parseBlockLine(line)!.last).filter((last) => last !== null);
const clear = () => blocks().flatMap((last) => JSON.parse(last.projection) as unknown[]);
/** A log as an earlier version wrote it: the workspace's key, no clear field. */
const writeEarlier = () => {
  const key = sealingKey({ owner: WORKSPACE_OWNER })!;
  const lines = events.map((event) => JSON.stringify(event));
  writeFileSync(file, `${[...sealBlock(key, "events/t1.ndjson", lines.slice(0, 2), [{}, {}]), ...sealBlock(key, "events/t1.ndjson", lines.slice(2), [{}, {}])].join("\n")}\n`);
};

beforeEach(() => {
  closeMessageDb();
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(EVENTS_DIR, { recursive: true });
  process.env.SAGAX_MCP_OAUTH_KEY = "cd".repeat(32); // a synthetic vault key, this process only
  resetAtRestState();
  setAtRestGrace(0);
  configureContentEncryption({
    mode: "on", autoMigrate: false, resolveBotOwner: () => WORKSPACE_OWNER,
    resolveOwner: (threadId) => owners[threadId] ?? { owner: WORKSPACE_OWNER, confidential: false },
  });
});
afterEach(() => {
  owners = {};
  resetAtRestState();
  configureContentEncryption({ mode: "off", autoMigrate: false });
  closeMessageDb();
  delete process.env.SAGAX_MCP_OAUTH_KEY;
});

describe("a conversation's event log", () => {
  it.each([false, true])("is written under the conversation's key with its clear fields (confidential: %s)", async (confidential) => {
    owners.t1 = { owner: "p1", confidential };
    const bus = new EventBus();
    for (const event of events) bus.publish(event);
    await bus.flush();
    const key = sealingKey({ thread: "t1" })!.keyId;
    expect(key).not.toBe(sealingKey({ owner: WORKSPACE_OWNER })!.keyId);
    expect(new Set(blocks().map((last) => last.keyId))).toEqual(new Set([key]));
    expect(clear()[1]).toEqual({ type: "item.started", createdAt: "2026-12-24T12:00:01.000Z", itemType: "tool" });
    expect(new LogReader(file).all(physical())).toMatchObject(events.map(({ type, threadId }) => ({ type, threadId })));
  });

  it("refuses a second declaration of its folder, and keeps the first", () => {
    const other = { id: "other", dir: EVENTS_DIR, scope: () => ({ owner: WORKSPACE_OWNER }), projection: () => ({}) };
    expect(() => registerSealedLog(other)).toThrow("already declared by thread-events");
  });
});

describe("an event log an earlier version wrote", () => {
  it("reads whole before anything rewrites it, tool runs and session ids included", () => {
    owners.t1 = { owner: "p1", confidential: false };
    writeEarlier();
    expect(new LogReader(file).all(physical())).toEqual(events);
    expect(readToolRuns(EVENTS_DIR, "t1")).toMatchObject([{ tool: "Bash", outcome: "ran" }]);
    expect(eventLogSessionIds(file)).toEqual(["11111111-2222-4333-8444-555555555555"]);
  });

  it.each([false, true])("takes its conversation's key and clear fields in one pass, no line lost (confidential: %s)", async (confidential) => {
    owners.t1 = { owner: "p1", confidential };
    writeEarlier();
    expect((await runAtRestMigration({ sliceMs: Infinity })).logs).toBe(1);
    expect(new Set(blocks().map((last) => last.keyId))).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expect(clear()[1]).toEqual({ type: "item.started", createdAt: "2026-12-24T12:00:01.000Z", itemType: "tool" });
    expect(new LogReader(file).all(physical())).toEqual(events);
    expect(readToolRuns(EVENTS_DIR, "t1")).toMatchObject([{ tool: "Bash", outcome: "ran" }]);
    // it goes with its person's keys, as its messages
    eraseContentOwner("p1");
    expect(new LogReader(file, undefined, { fromDisk: true }).all(physical())).toEqual(events.map(() => null));
  });
});
