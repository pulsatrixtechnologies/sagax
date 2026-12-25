// A conversation's event log keeps its own storage declaration (its key, its
// clear fields) with every other sealed log of the server loaded beside it,
// and a log written under another declaration stays readable, then takes the
// conversation's (server/encryption/content-at-rest.ts).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readToolRuns } from "../activity/activity.ts";
import { DATA_DIR, EVENTS_DIR } from "../config.ts";
import { LogReader, appendLog, migrateLogFile, migrateLogFileSync, registerSealedLog, resetAtRestState, runAtRestMigration, sealingKey, setAtRestGrace } from "../encryption/content-at-rest.ts";
import { parseBlockLine, sealBlock } from "../encryption/content-file-crypto.ts";
import { WORKSPACE_OWNER, type KekProvider } from "../encryption/content-keys.ts";
import { eventLogSessionIds } from "../engines/engine-transcripts.ts";
import { closeMessageDb, configureContentEncryption, contentKeyForOwner, contentOwnerChanged, eraseContentOwner, unlockContentKeys } from "../messages/message-db.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { EventBus } from "./bus.ts";
// the store of the product rows, loaded after the bus as the server does
import "../insights/events-store.ts";
import "../decision-log.ts";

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

// A key service that answers later, or refuses a key on this launch: a log
// is rewritten only under a key that is there.
describe("an event log whose conversation's key is not available yet", () => {
  const LINES = 600; // more than one batch of the rewrite, cut inside a block of 3
  const refused = new Set<string>();
  let wait: Promise<void> | null = null;
  let making: Promise<void> | null = null;
  const remote: KekProvider = {
    id: "remote-unit",
    wrap: async (dek, aad) => {
      const wrapped = Buffer.from(dek).reverse();
      if (making) await making;
      return { provider: "remote-unit", ref: aad.toString("base64"), wrapped };
    },
    unwrap: async (wrapped, aad) => {
      const owner = [...refused].find((name) => aad.includes(name));
      if (owner && !wait) throw new Error("refused");
      if (owner) await wait;
      return Buffer.from(wrapped.wrapped).reverse();
    },
  };
  const configure = (autoMigrate = false) => configureContentEncryption({
    mode: "on", autoMigrate, provider: remote, resolveBotOwner: () => WORKSPACE_OWNER,
    resolveOwner: (threadId) => owners[threadId] ?? { owner: WORKSPACE_OWNER, confidential: false },
  });
  const records = Array.from({ length: LINES }, (_unused, i) => ({ ...events[3], eventId: `e${i}`, delta: `harbor ${i}` }));
  const keyIds = () => new Set(blocks().map((last) => last.keyId));
  const expectSealed = () => {
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("harbor");
    expect(physical()).toHaveLength(LINES);
    expect(physical().every((line) => parseBlockLine(line) !== null)).toBe(true);
  };
  const expectWhole = () => expect(new LogReader(file, undefined, { fromDisk: true }).all(physical())).toEqual(records);
  /** The log an earlier version wrote, then a new launch. `size`: records per block. */
  const relaunch = async (size = 1) => {
    configure();
    for (const owner of [WORKSPACE_OWNER, "p1"]) {
      contentKeyForOwner(owner);
      await vi.waitFor(() => expect(contentKeyForOwner(owner)).not.toBeNull());
    }
    const key = sealingKey({ owner: WORKSPACE_OWNER })!;
    const out: string[] = [];
    for (let i = 0; i < LINES; i += size) {
      const part = records.slice(i, i + size);
      out.push(...sealBlock(key, "events/t1.ndjson", part.map((record) => JSON.stringify(record)), part.map(() => ({}))));
    }
    writeFileSync(file, `${out.join("\n")}\n`);
    refused.add("p1");
    closeMessageDb();
    configure();
    return key.keyId;
  };
  beforeEach(() => { owners.t1 = { owner: "p1", confidential: false }; });
  afterEach(() => { refused.clear(); wait = null; making = null; });

  it.each([1, 3])("keeps every line as it is while the key is refused, then takes it (blocks of %i)", async (size) => {
    const workspace = await relaunch(size);
    expect((await unlockContentKeys()).failed).toBe(1);
    const before = readFileSync(file, "utf8");
    expect((await runAtRestMigration({ sliceMs: Infinity })).locked).toBeGreaterThan(0);
    expect(await migrateLogFile(file, true)).toMatchObject({ plainLeft: true });
    migrateLogFileSync(file);
    expectSealed();
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(keyIds()).toEqual(new Set([workspace]));
    expectWhole();

    refused.clear();
    await unlockContentKeys();
    expect(await runAtRestMigration({ sliceMs: Infinity })).toMatchObject({ logs: 1, locked: 0 });
    expectSealed();
    expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expectWhole();
  });

  it("stays sealed on disk at every moment while the key takes time to open", async () => {
    const workspace = await relaunch();
    let release = () => {};
    wait = new Promise((resolve) => { release = resolve; });
    const unlocking = unlockContentKeys();
    await vi.waitFor(() => expect(sealingKey({ owner: WORKSPACE_OWNER })).not.toBeNull());
    for (let round = 0; round < 5; round++) {
      await runAtRestMigration({ sliceMs: Infinity });
      expectSealed();
      const rewriting = migrateLogFile(file, true);
      for (let done = false; !done;) {
        done = await Promise.race([rewriting.then(() => true), new Promise<boolean>((resolve) => setImmediate(() => resolve(false)))]);
        expectSealed();
        for (const name of readdirSync(EVENTS_DIR)) expect(readFileSync(join(EVENTS_DIR, name), "utf8")).not.toContain("harbor");
      }
    }
    expect(keyIds()).toEqual(new Set([workspace]));
    release();
    await unlocking;
    expect((await runAtRestMigration({ sliceMs: Infinity })).logs).toBe(1);
    expectSealed();
    expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expectWhole();
  });

  it("leaves a plain line among them as it is, and seals it with the rest later", async () => {
    await relaunch();
    await unlockContentKeys();
    const extra = { ...events[3], eventId: "plain", delta: "meadow" };
    const before = `${readFileSync(file, "utf8")}${JSON.stringify(extra)}\n`;
    writeFileSync(file, before);
    await migrateLogFile(file, true);
    await runAtRestMigration({ sliceMs: Infinity });
    expect(readFileSync(file, "utf8")).toBe(before);
    refused.clear();
    await unlockContentKeys();
    await runAtRestMigration({ sliceMs: Infinity });
    expect(readFileSync(file, "utf8")).not.toMatch(/harbor|meadow/);
    expect(new LogReader(file, undefined, { fromDisk: true }).all(physical())).toEqual([...records, extra]);
  });

  it("in a log of several conversations, seals the lines whose key is there and keeps the others' blocks", async () => {
    owners.t2 = { owner: WORKSPACE_OWNER, confidential: false };
    const workspace = await relaunch();
    await unlockContentKeys();
    const log = join(DATA_DIR, "decisions", "2026-12.ndjson");
    mkdirSync(join(DATA_DIR, "decisions"), { recursive: true });
    const rows = Array.from({ length: 90 }, (_unused, i) => ({ at: "2026-12-24T12:00:00.000Z", threadId: i % 30 < 15 ? "t1" : "t2", summary: `harbor ${i}` }));
    const key = sealingKey({ owner: WORKSPACE_OWNER })!;
    const lines: string[] = [];
    for (let i = 0; i < rows.length; i += 3) lines.push(...sealBlock(key, "decisions/2026-12.ndjson", rows.slice(i, i + 3).map((row) => JSON.stringify(row)), [{}, {}, {}]));
    writeFileSync(log, `${lines.join("\n")}\n`);
    const onDisk = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
    const whole = () => {
      expect(readFileSync(log, "utf8")).not.toContain("harbor");
      expect(new LogReader(log, undefined, { fromDisk: true }).all(onDisk())).toEqual(rows);
    };
    expect(await migrateLogFile(log, true)).toEqual({ outcome: "done", plainLeft: true });
    whole();
    expect(onDisk().slice(0, 15)).toEqual(lines.slice(0, 15));
    refused.clear();
    await unlockContentKeys();
    expect(await migrateLogFile(log, true)).toEqual({ outcome: "done", plainLeft: false });
    whole();
    const used = new Set(onDisk().map((line) => parseBlockLine(line)!.last?.keyId).filter(Boolean));
    expect(used).toEqual(new Set([workspace, sealingKey({ thread: "t1" })!.keyId]));
  });

  /** Three events through the bus, the file read at every moment of it. */
  const append = async () => {
    const texts: string[] = [];
    const read = () => { if (existsSync(file)) texts.push(readFileSync(file, "utf8")); };
    const bus = new EventBus(async (path, data, options) => { read(); await appendLog(path, data, options); read(); });
    for (const event of events.slice(1)) { bus.publish(event); await bus.flush(); read(); }
    expect(texts.length).toBeGreaterThan(3);
    for (const line of texts.flatMap((text) => text.split("\n").filter(Boolean))) expect(parseBlockLine(line)).not.toBeNull();
    expect(physical()).toHaveLength(3);
    expect(keyIds()).toEqual(new Set([sealingKey({ owner: WORKSPACE_OWNER })!.keyId]));
    expect(clear()[0]).toEqual({ type: "item.started", createdAt: "2026-12-24T12:00:01.000Z", itemType: "tool" });
    // the log masks a text that was cut, so later reads are held to the first
    const written = new LogReader(file).all(physical());
    expect(written).toMatchObject(events.slice(1).map(({ type, threadId, createdAt }) => ({ type, threadId, createdAt })));
    expect(written[0]).toEqual(events[1]);
    const whole = () => expect(new LogReader(file, undefined, { fromDisk: true }).all(physical())).toEqual(written);
    whole();
    return whole;
  };
  const expectTaken = (whole: () => void) => {
    expect(physical().every((line) => parseBlockLine(line) !== null)).toBe(true);
    expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    whole();
  };

  it.each([false, true])("seals the lines appended while the key is refused, then gives them the conversation's (confidential: %s)", async (confidential) => {
    owners.t1 = { owner: "p1", confidential };
    await relaunch();
    rmSync(file);
    await unlockContentKeys();
    // a confidential conversation's own key is made at its first use: refused as its person's
    contentKeyForOwner("p1");
    await new Promise((resolve) => setImmediate(resolve));
    expect(sealingKey({ thread: "t1" })).toBeNull();
    const whole = await append();
    expect((await runAtRestMigration({ sliceMs: Infinity })).locked).toBeGreaterThan(0);
    expect(keyIds()).toEqual(new Set([sealingKey({ owner: WORKSPACE_OWNER })!.keyId]));
    whole();
    refused.clear();
    await unlockContentKeys();
    await vi.waitFor(() => expect(sealingKey({ thread: "t1" })).not.toBeNull());
    expect(await runAtRestMigration({ sliceMs: Infinity })).toMatchObject({ logs: 1, locked: 0 });
    expectTaken(whole);
  });

  it("seals a new person's lines while their key is being made, then the pass it asked for gives them theirs", async () => {
    configure(true);
    contentKeyForOwner(WORKSPACE_OWNER);
    await vi.waitFor(() => expect(contentKeyForOwner(WORKSPACE_OWNER)).not.toBeNull());
    await runAtRestMigration({ sliceMs: Infinity });
    let release = () => {};
    making = new Promise((resolve) => { release = resolve; });
    const whole = await append();
    release();
    // no call to the migration here: it comes by itself
    await vi.waitFor(() => expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId])), { timeout: 5_000 });
    expectTaken(whole);
  });

  it("is still whole and sealed after a change of hands to a person whose key is not there yet", async () => {
    owners.t1 = { owner: "p1", confidential: true };
    await relaunch();
    refused.clear();
    await unlockContentKeys();
    await runAtRestMigration({ sliceMs: Infinity });
    expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    owners.t1 = { owner: "p2", confidential: true };
    contentOwnerChanged(["t1"]);
    eraseContentOwner("p1");
    expectSealed();
    expectWhole();
    await vi.waitFor(() => expect(sealingKey({ thread: "t1" })).not.toBeNull());
    await runAtRestMigration({ sliceMs: Infinity });
    expectSealed();
    expect(keyIds()).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expectWhole();
  });
});
