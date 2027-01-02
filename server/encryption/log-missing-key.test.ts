// A sealed log takes no plain line while the key its line should take is
// missing (a key service that refuses a key on this launch, a new person's key
// still being made): the line waits under the workspace's key, and takes its
// own once that key opens (server/encryption/content-at-rest.ts).
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventBus } from "../harness/bus.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { adminActivityFileFor, appendAdminAction, flushAdminActivity } from "../activity/admin-activity.ts";
import { DATA_DIR, EVENTS_DIR, NATIVE_DIR } from "../config.ts";
import { verifyJournal } from "../action-journal.ts";
import { appendDecision, decisionFileFor, flushDecisionLog, readSealedChain, scrubThreadDecisions, sealedDecisionSources } from "../decision-log.ts";
import { appendNative, flushNativeLogs } from "../drivers/native.ts";
import { flushMemoryJournal, journalFile, JOURNAL_DIR, recordMemoryChange, resetMemoryJournalState } from "../memory/memory-journal.ts";
import { closeMessageDb, configureContentEncryption, contentKeyById, contentKeyForOwner, contentOwnerChanged, eraseContentOwner, unlockContentKeys } from "../messages/message-db.ts";
import { LogReader, readAtRestSync, resetAtRestState, runAtRestMigration, sealingKey, setAtRestGrace } from "./content-at-rest.ts";
import { parseBlockLine, sealBlock } from "./content-file-crypto.ts";
import { WORKSPACE_OWNER, type KekProvider } from "./content-keys.ts";

let owners: Record<string, { owner: string; confidential: boolean }> = {};
let botOwners: Record<string, string> = {};
/** Owners whose key the service refuses to open on this launch. */
const refused = new Set<string>();
/** Set: the service is still making a new key. */
let making: Promise<void> | null = null;
const remote: KekProvider = {
  id: "remote-unit",
  wrap: async (dek, aad) => {
    const wrapped = Buffer.from(dek).reverse();
    if (making) await making;
    return { provider: "remote-unit", ref: aad.toString("base64"), wrapped };
  },
  unwrap: async (wrapped, aad) => {
    if ([...refused].some((name) => aad.includes(name))) throw new Error("refused");
    return Buffer.from(wrapped.wrapped).reverse();
  },
};
const configure = (autoMigrate = false) => configureContentEncryption({
  mode: "on", autoMigrate, provider: remote,
  // as the server answers: a bot or a conversation that is not there any more is said to be gone
  resolveBotOwner: (botId) => botOwners[botId] ?? null,
  resolveOwner: (threadId) => owners[threadId] ?? { owner: WORKSPACE_OWNER, confidential: false, gone: true },
});
/** The keys of the workspace and of `people` exist; a new launch then refuses `locked`. */
async function launch(people: readonly string[], locked: readonly string[]): Promise<void> {
  for (const owner of [WORKSPACE_OWNER, ...people]) {
    contentKeyForOwner(owner);
    await vi.waitFor(() => expect(contentKeyForOwner(owner)).not.toBeNull());
  }
  for (const owner of locked) refused.add(owner);
  closeMessageDb();
  configure();
  expect((await unlockContentKeys()).failed).toBe(locked.length);
}
/** The service answers again, as at the next start. */
async function reopen(): Promise<void> {
  refused.clear();
  await unlockContentKeys();
}

const physical = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean);
const keyIds = (file: string) => new Set(physical(file).map((line) => parseBlockLine(line)?.last?.keyId).filter(Boolean));
const workspaceKey = () => sealingKey({ owner: WORKSPACE_OWNER })!.keyId;
const opened = (file: string) => new LogReader(file, undefined, { fromDisk: true }).all(physical(file));
/** Nothing readable in the folder, hidden copies included, and every line of the file a sealed one. */
function expectSealed(file: string): void {
  for (const name of readdirSync(join(file, ".."))) expect(readFileSync(join(file, "..", name), "utf8"), name).not.toMatch(/harbor|meadow/);
  expect(physical(file).filter((line) => parseBlockLine(line) === null)).toEqual([]);
}

const decisions = () => decisionFileFor(DATA_DIR, new Date());
const decision = (threadId: string, summary: string) => ({ threadId, botId: "b1", tool: "Bash", summary, decision: "auto-approved" as const, source: "full-access" as const });

beforeEach(() => {
  closeMessageDb();
  rmSync(DATA_DIR, { recursive: true, force: true });
  for (const dir of [NATIVE_DIR, JOURNAL_DIR, join(DATA_DIR, "decisions")]) mkdirSync(dir, { recursive: true });
  process.env.SAGAX_MCP_OAUTH_KEY = "cd".repeat(32); // a synthetic vault key, this process only
  resetAtRestState();
  resetMemoryJournalState();
  setAtRestGrace(0);
  owners = { t1: { owner: "p1", confidential: false }, t3: { owner: "p1", confidential: false } };
  botOwners = { b1: "p1" };
  configure();
});
afterEach(async () => {
  await flushDecisionLog(DATA_DIR);
  refused.clear();
  making = null;
  resetAtRestState();
  configureContentEncryption({ mode: "off", autoMigrate: false });
  closeMessageDb();
  delete process.env.SAGAX_MCP_OAUTH_KEY;
});

describe("a line appended while its key is refused", () => {
  it("of the native log waits under the workspace's key, then takes the conversation's", async () => {
    await launch(["p1"], ["p1"]);
    const file = join(NATIVE_DIR, "t1.ndjson");
    appendNative("t1", { dir: "out", source: "test", msg: { text: "harbor one" } });
    appendNative("t1", { dir: "in", source: "test", msg: { text: "harbor two" } });
    flushNativeLogs();
    expectSealed(file);
    expect(keyIds(file)).toEqual(new Set([workspaceKey()]));
    const written = opened(file);
    expect(written).toMatchObject([{ dir: "out", msg: { text: "harbor one" } }, { dir: "in", msg: { text: "harbor two" } }]);
    expect((await runAtRestMigration({ sliceMs: Infinity })).locked).toBeGreaterThan(0);
    expectSealed(file);

    await reopen();
    expect(await runAtRestMigration({ sliceMs: Infinity })).toMatchObject({ logs: 1, locked: 0 });
    expectSealed(file);
    expect(keyIds(file)).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expect(opened(file)).toEqual(written);
  });

  it("of the decision log waits under the workspace's key, then takes its conversation's", async () => {
    owners.t2 = { owner: WORKSPACE_OWNER, confidential: false };
    await launch(["p1"], ["p1"]);
    appendDecision(DATA_DIR, decision("t1", "harbor one"));
    appendDecision(DATA_DIR, decision("t2", "harbor of the room"));
    appendDecision(DATA_DIR, decision("t1", "harbor two"));
    await flushDecisionLog(DATA_DIR);
    expectSealed(decisions());
    expect(keyIds(decisions())).toEqual(new Set([workspaceKey()]));
    const written = opened(decisions());
    expect(written).toMatchObject([{ threadId: "t1", summary: "harbor one" }, { threadId: "t2" }, { threadId: "t1", summary: "harbor two" }]);
    // the pass leaves them as they are and comes back for them
    const before = readFileSync(decisions(), "utf8");
    expect((await runAtRestMigration({ sliceMs: Infinity })).locked).toBeGreaterThan(0);
    expect(readFileSync(decisions(), "utf8")).toBe(before);

    await reopen();
    expect((await runAtRestMigration({ sliceMs: Infinity })).locked).toBe(0);
    expectSealed(decisions());
    const blocks = physical(decisions()).map((line) => parseBlockLine(line)!.last!);
    expect(blocks.map((block) => [(JSON.parse(block.projection) as Array<{ threadId: string }>)[0]!.threadId, block.keyId])).toEqual([
      ["t1", sealingKey({ thread: "t1" })!.keyId], ["t2", workspaceKey()], ["t1", sealingKey({ thread: "t1" })!.keyId],
    ]);
    expect(opened(decisions())).toEqual(written);
  });

  it("of a bot's memory journal waits under the workspace's key, then takes the bot's", async () => {
    await launch(["p1"], ["p1"]);
    recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "harbor before", after: "harbor after" });
    await flushMemoryJournal("b1");
    const file = journalFile("b1");
    expectSealed(file);
    expect(keyIds(file)).toEqual(new Set([workspaceKey()]));
    const written = opened(file);
    expect(written).toMatchObject([{ botId: "b1", before: "harbor before" }]);

    await reopen();
    expect(await runAtRestMigration({ sliceMs: Infinity })).toMatchObject({ logs: 1, locked: 0 });
    expectSealed(file);
    expect(keyIds(file)).toEqual(new Set([sealingKey({ bot: "b1" })!.keyId]));
    expect(opened(file)).toEqual(written);
  });

  it("of a new person, whose key is still being made, is sealed too and takes that key by itself", async () => {
    configure(true);
    contentKeyForOwner(WORKSPACE_OWNER);
    await vi.waitFor(() => expect(contentKeyForOwner(WORKSPACE_OWNER)).not.toBeNull());
    let made = () => {};
    making = new Promise((resolve) => { made = resolve; });
    const file = join(NATIVE_DIR, "t1.ndjson");
    appendNative("t1", { dir: "out", source: "test", msg: { text: "harbor one" } });
    appendDecision(DATA_DIR, decision("t1", "harbor two"));
    await flushDecisionLog(DATA_DIR);
    for (const log of [file, decisions()]) {
      expectSealed(log);
      expect(keyIds(log)).toEqual(new Set([workspaceKey()]));
    }
    made();
    // no call to the migration here: the pass the append asked for does it
    await vi.waitFor(() => {
      const own = sealingKey({ thread: "t1" })?.keyId;
      expect(own).toBeTruthy();
      expect([keyIds(file), keyIds(decisions())]).toEqual([new Set([own]), new Set([own])]);
    }, { timeout: 5_000 });
    expect(opened(file)).toMatchObject([{ msg: { text: "harbor one" } }]);
    expect(opened(decisions())).toMatchObject([{ summary: "harbor two" }]);
  });
});

describe("the decisions of a conversation, scrubbed while a key is refused", () => {
  it("leave no row in the clear, its neighbours' neither", async () => {
    await launch(["p1"], ["p1"]);
    // rows waiting under the workspace's key: two conversations of one person in one block
    const rows = [decision("t1", "harbor one"), decision("t3", "meadow of another conversation"), decision("t1", "harbor two")].map((row, i) => ({ at: `2026-12-25T12:00:0${i}.000Z`, ...row }));
    const projection = (row: (typeof rows)[number]) => ({ at: row.at, threadId: row.threadId, botId: row.botId, decision: row.decision, source: row.source });
    writeFileSync(decisions(), `${sealBlock(sealingKey({ owner: WORKSPACE_OWNER })!, `decisions/${basename(decisions())}`, rows.map((row) => JSON.stringify(row)), rows.map(projection)).join("\n")}\n`);
    expect(opened(decisions())).toEqual(rows);

    expect(await scrubThreadDecisions(DATA_DIR, "t1")).toBe(2);
    expectSealed(decisions());
    expect(opened(decisions())).toEqual([{ ...rows[0], summary: undefined }, rows[1], { ...rows[2], summary: undefined }].map((row) => JSON.parse(JSON.stringify(row))));

    await reopen();
    await runAtRestMigration({ sliceMs: Infinity });
    expectSealed(decisions());
    expect(keyIds(decisions())).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expect(opened(decisions()).map((row) => (row as { summary?: string }).summary)).toEqual([undefined, "meadow of another conversation", undefined]);
  });
});

describe("a conversation that changes hands to a person whose key is not there yet", () => {
  it("keeps its decision rows sealed, and whole after the earlier owner is erased", async () => {
    owners.t2 = { owner: "p9", confidential: false };
    await launch(["p1", "p9"], []);
    appendDecision(DATA_DIR, decision("t1", "harbor one"));
    appendDecision(DATA_DIR, decision("t2", "meadow of someone else"));
    appendDecision(DATA_DIR, decision("t1", "harbor two"));
    await flushDecisionLog(DATA_DIR);
    const written = opened(decisions());
    expect(written).toMatchObject([{ summary: "harbor one" }, { summary: "meadow of someone else" }, { summary: "harbor two" }]);
    const others = sealingKey({ thread: "t2" })!.keyId;

    // the new owner's key is still being made
    let made = () => {};
    making = new Promise((resolve) => { made = resolve; });
    owners.t1 = { owner: "p2", confidential: false };
    contentOwnerChanged(["t1"]);
    eraseContentOwner("p1");
    expectSealed(decisions());
    expect(opened(decisions())).toEqual(written);
    // another person's row keeps that person's key
    expect(physical(decisions()).map((line) => parseBlockLine(line)!.last!.keyId)).toEqual([workspaceKey(), others, workspaceKey()]);

    made();
    await vi.waitFor(() => expect(sealingKey({ thread: "t1" })).not.toBeNull());
    await runAtRestMigration({ sliceMs: Infinity });
    expectSealed(decisions());
    expect(keyIds(decisions())).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId, sealingKey({ thread: "t2" })!.keyId]));
    expect(opened(decisions())).toEqual(written);
    expect(existsSync(decisions())).toBe(true);
  });
});

describe("sealed logs while neither key is available", () => {
  const nativeLog = join(NATIVE_DIR, "t1.ndjson");
  const events = join(EVENTS_DIR, "t1.ndjson");
  const send = async () => {
    const bus = new EventBus();
    bus.publish({ type: "item.started", threadId: "t1", eventId: "event1", itemId: "item1", itemType: "tool", title: "harbor event", createdAt: new Date().toISOString() } as RuntimeEvent);
    await bus.flush();
  };

  it("drains each writer without another append, respecting a scrub while waiting", async () => {
    await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
    mkdirSync(EVENTS_DIR, { recursive: true });
    await send();
    appendNative("t1", { dir: "out", source: "test", msg: "harbor one" });
    appendNative("t1", { dir: "out", source: "test", msg: "harbor two" });
    appendDecision(DATA_DIR, decision("t1", "harbor decision"));
    appendDecision(DATA_DIR, decision("t3", "meadow"));
    recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "harbor before", after: "harbor after" });
    appendAdminAction(DATA_DIR, { category: "config", action: "config.update", actor: { kind: "cli" }, after: { name: "harbor admin" } });
    await Promise.all([flushDecisionLog(DATA_DIR), flushMemoryJournal("b1"), flushAdminActivity(DATA_DIR)]);
    const admin = adminActivityFileFor(DATA_DIR, new Date());
    const files = [nativeLog, events, decisions(), journalFile("b1"), admin];
    expect(files.filter(existsSync)).toEqual([]);
    expect(await scrubThreadDecisions(DATA_DIR, "t1")).toBe(1);
    await reopen();
    await vi.waitFor(() => expect(files.every((file) => existsSync(file))).toBe(true), { timeout: 5000 });
    for (const file of files) expectSealed(file);
    expect(opened(nativeLog)).toMatchObject([{ msg: "harbor one" }, { msg: "harbor two" }]);
    expect(opened(events)).toMatchObject([{ title: "harbor event" }]);
    expect(opened(decisions())).toMatchObject([{ threadId: "t1" }, { summary: "meadow" }]);
    expect(opened(decisions())[0]).not.toHaveProperty("summary");
    expect(opened(journalFile("b1"))).toMatchObject([{ before: "harbor before", diff: expect.stringContaining("+harbor after") }]);
    expect(opened(admin)).toMatchObject([{ after: { name: "harbor admin" } }]);
  });

  it("keeps existing rows under the former key until they can move, and only then erases it", async () => {
    await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
    mkdirSync(EVENTS_DIR, { recursive: true });
    await send();
    appendNative("t1", { dir: "out", source: "test", msg: "harbor one" });
    appendDecision(DATA_DIR, decision("t1", "harbor decision"));
    appendDecision(DATA_DIR, decision("t3", "meadow"));
    await flushDecisionLog(DATA_DIR);
    const files = [nativeLog, events, decisions()];
    const before = files.map(opened);
    owners.t1 = { owner: "p2", confidential: false };
    contentOwnerChanged(["t1"]);
    for (const file of files) expectSealed(file);
    expect(eraseContentOwner("p1")).toMatchObject({ keys: 0, waiting: 1 });
    expect(files.map(opened)).toEqual(before);
    await reopen();
    expect(eraseContentOwner("p1")).toMatchObject({ keys: 1, waiting: 0 });
    for (const file of files) {
      expectSealed(file);
      expect(keyIds(file)).toContain(sealingKey({ thread: "t1" })!.keyId);
    }
    expect(opened(nativeLog)).toEqual(before[0]);
    expect(opened(events)).toEqual(before[1]);
    expect(opened(decisions())[0]).toEqual(before[2]![0]);
  });
});

it("restores decisions in order when the second person's key opens first", async () => {
  owners.t3 = { owner: "p2", confidential: false };
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p1", "p2"]);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  appendDecision(DATA_DIR, decision("t3", "meadow"));
  await flushDecisionLog(DATA_DIR);
  refused.delete("p2");
  await unlockContentKeys();
  await vi.waitFor(() => expect(opened(decisions())).toMatchObject([{ summary: "meadow" }]), { timeout: 2500 });
  expectSealed(decisions());
  await reopen();
  await vi.waitFor(() => expect(opened(decisions())).toMatchObject([{ summary: "harbor" }, { summary: "meadow" }]), { timeout: 2500 });
  expectSealed(decisions());
});

it("drops an oversized row without displacing earlier or later rows", async () => {
  await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
  const file = join(NATIVE_DIR, "t1.ndjson");
  for (const msg of ["harbor", "meadow ".repeat(600_000), "harbor again"]) {
    appendNative("t1", { dir: "out", source: "test", msg });
  }
  expect(existsSync(file)).toBe(false);
  await reopen();
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 2500 });
  expectSealed(file);
  expect(opened(file)).toMatchObject([{ msg: "harbor" }, { msg: "harbor again" }]);
});

it("keeps the first 4096 waiting rows across files", async () => {
  await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
  const file = join(NATIVE_DIR, "t1.ndjson");
  for (let msg = 0; msg < 4096; msg++) appendNative("t1", { dir: "in", source: "test", msg });
  flushNativeLogs();
  appendNative("t3", { dir: "out", source: "test", msg: "harbor overflow" });
  expect(existsSync(file)).toBe(false);
  await reopen();
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 5000 });
  expectSealed(file);
  const rows = opened(file);
  expect(rows).toHaveLength(4096);
  expect(rows.at(-1)).toMatchObject({ msg: 4095 });
  expect(existsSync(join(NATIVE_DIR, "t3.ndjson"))).toBe(false);
});

it("does not restore pending content of an erased owner alongside a surviving decision", async () => {
  owners.t3 = { owner: "p2", confidential: false };
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p1", "p2"]);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  appendDecision(DATA_DIR, decision("t3", "meadow"));
  recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "harbor before", after: "harbor after" });
  await Promise.all([flushDecisionLog(DATA_DIR), flushMemoryJournal("b1")]);
  eraseContentOwner("p1");
  await reopen();
  await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
  expect(opened(decisions())).toMatchObject([{ summary: "meadow" }]);
  expect(existsSync(journalFile("b1"))).toBe(false);
});

it.each([10, 6000])("retains %i sealed rows on disk across a transfer and restart", async (count) => {
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
  const file = join(NATIVE_DIR, "t1.ndjson");
  for (let msg = 0; msg < count; msg++) appendNative("t1", { dir: "in", source: "test", msg });
  flushNativeLogs();
  const before = opened(file);
  expect(before).toHaveLength(count);
  owners.t1 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t1"]);
  expectSealed(file);
  expect.soft(physical(file).length).toBe(count);
  closeMessageDb();
  resetAtRestState();
  setAtRestGrace(0);
  configure();
  await reopen();
  await runAtRestMigration({ sliceMs: Infinity });
  expectSealed(file);
  expect(opened(file).length).toBe(count);
  expect(opened(file)).toEqual(before);
  expect(keyIds(file)).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
});

it("deletes waiting memory through the bot deletion route", async () => {
  const { handleBotDeleteAndRequests } = await import("../routes/bots-mutate-delete.ts");
  const { eraseRemovedBot } = await import("../bots/bot-deletion.ts");
  await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
  recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "harbor", after: "meadow" });
  await flushMemoryJournal("b1");
  const json = vi.fn();
  await handleBotDeleteAndRequests({
    path: "/api/bots/b1", method: "DELETE", auth: { kind: "session", scopes: ["admin"] }, json,
    deleteBotWithLifecycle: async (id: string) => ({ status: 200, body: await eraseRemovedBot(id, [], () => {}) }),
  } as unknown as Parameters<typeof handleBotDeleteAndRequests>[0]);
  expect(json).toHaveBeenCalledWith(undefined, 200, true);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  await flushDecisionLog(DATA_DIR);
  await reopen();
  await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
  expect(existsSync(journalFile("b1"))).toBe(false);
});

it("backs off a full queue and wakes on key recovery", async () => {
  await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
  const { PendingLog } = await import("./pending-log.ts");
  const file = join(NATIVE_DIR, "t1.ndjson");
  vi.useFakeTimers();
  try {
    const seal = vi.fn((_file: string, rows: readonly unknown[]) => rows.map(() => ""));
    const queue = new PendingLog({ busy: () => false, forgotten: () => false, owner: () => "p1", seal, appended: vi.fn(), landed: vi.fn() });
    queue.append(file, Array<string>(4096).fill("{}"), () => [""]);
    for (let msg = 0; msg < 4096; msg++) appendNative("t1", { dir: "in", source: "test", msg });
    flushNativeLogs();
    vi.advanceTimersByTime(5000);
    expect(seal).toHaveBeenCalledTimes(3);
    queue.clear();
    await reopen();
    vi.advanceTimersByTime(500);
    expect(opened(file)).toHaveLength(4096);
  } finally { vi.useRealTimers(); }
});

it("writes queued insights in order under the workspace key", async () => {
  const { appendInsightEvent, bindProductInsightsEnabled, eventsFileFor } = await import("../insights/events-store.ts");
  await launch([], [WORKSPACE_OWNER]);
  bindProductInsightsEnabled(() => true);
  try {
    const now = new Date();
    const file = eventsFileFor(DATA_DIR, now);
    for (const x of ["harbor", "meadow"]) {
      expect(await appendInsightEvent(DATA_DIR, { n: "view", t: now.toISOString(), x })).toBe(true);
    }
    expect(existsSync(file)).toBe(false);
    await reopen();
    await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 2500 });
    expectSealed(file);
    expect(opened(file)).toMatchObject([{ x: "harbor" }, { x: "meadow" }]);
    expect(keyIds(file)).toEqual(new Set([workspaceKey()]));
  } finally { bindProductInsightsEnabled(() => false); }
});

it("moves one decision out of a shared block after a restart", async () => {
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  appendDecision(DATA_DIR, decision("t3", "meadow"));
  await flushDecisionLog(DATA_DIR);
  const file = decisions();
  const before = opened(file);
  owners.t1 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t1"]);
  closeMessageDb();
  resetAtRestState();
  configure();
  await reopen();
  await runAtRestMigration({ sliceMs: Infinity });
  expectSealed(file);
  expect(keyIds(file)).toContain(sealingKey({ thread: "t1" })!.keyId);
  expect(opened(file)).toEqual(before);
});

it("does not adopt an unassigned journal as workspace content during erasure", async () => {
  await launch(["p1"], []);
  recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "harbor", after: "meadow" });
  await flushMemoryJournal("b1");
  delete botOwners.b1;
  eraseContentOwner("p1");
  expectSealed(journalFile("b1"));
  expect(opened(journalFile("b1")).filter(Boolean)).toEqual([]);
});

/** A new process on the same folder: nothing of this one's memory is left. */
async function restart(...locked: string[]): Promise<void> {
  closeMessageDb();
  resetAtRestState();
  setAtRestGrace(0);
  refused.clear();
  for (const owner of locked) refused.add(owner);
  configure();
  await unlockContentKeys();
}
const native = (threadId: string) => join(NATIVE_DIR, `${threadId}.ndjson`);
const plainRows = (count: number) => Array.from({ length: count }, (_, msg) => ({ at: "2026-12-25T12:00:00.000Z", dir: "in", source: "test", msg }));

it.each([10, 6000])("keeps %i rows from before encryption in the file across a transfer with no key", async (count) => {
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
  const rows = plainRows(count);
  writeFileSync(native("t1"), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
  const bytes = readFileSync(native("t1"));
  owners.t1 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t1"]);
  expect(readFileSync(native("t1")).equals(bytes)).toBe(true);
  await restart();
  await runAtRestMigration({ sliceMs: Infinity });
  expectSealed(native("t1"));
  expect(opened(native("t1"))).toEqual(rows);
  expect(keyIds(native("t1"))).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
});

it("keeps 6000 transferred rows while the earlier owner's erasure waits, across restarts", async () => {
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
  for (let msg = 0; msg < 6000; msg++) appendNative("t1", { dir: "in", source: "test", msg });
  flushNativeLogs();
  const before = opened(native("t1"));
  owners.t1 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t1"]);
  expect(eraseContentOwner("p1")).toMatchObject({ keys: 0, waiting: 1 });
  await restart(WORKSPACE_OWNER, "p2");
  expect(eraseContentOwner("p1")).toMatchObject({ keys: 0, waiting: 1 });
  expect(opened(native("t1"))).toEqual(before);
  await restart();
  expect(eraseContentOwner("p1")).toMatchObject({ keys: 1, waiting: 0 });
  await restart();
  expectSealed(native("t1"));
  expect(opened(native("t1"))).toEqual(before);
  expect(keyIds(native("t1"))).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
});

it("keeps a line passed to the workspace while its key is closed, through the earlier owner's erasure", async () => {
  await launch(["p1"], [WORKSPACE_OWNER]);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  appendDecision(DATA_DIR, decision("t3", "meadow"));
  await flushDecisionLog(DATA_DIR);
  owners.t1 = { owner: WORKSPACE_OWNER, confidential: false };
  contentOwnerChanged(["t1"]);
  delete owners.t3;
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 1 });
  await restart();
  // a pass before the erasure is tried again gives the workspace its own line, never one of a conversation that is gone
  await runAtRestMigration({ sliceMs: Infinity });
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 0 });
  expectSealed(decisions());
  expect(opened(decisions()).filter(Boolean)).toMatchObject([{ threadId: "t1", summary: "harbor" }]);
});

it("clears what waits of an erased person after their bots and conversations went", async () => {
  owners.t2 = { owner: "p2", confidential: false };
  owners.t4 = { owner: "p1", confidential: false };
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p1", "p2"]);
  for (const [threadId, summary] of [["t1", "harbor"], ["t2", "meadow"], ["t3", "harbor again"], ["t4", "meadow passed on"]] as const) appendDecision(DATA_DIR, decision(threadId, summary));
  await flushDecisionLog(DATA_DIR);
  owners.t4 = { owner: WORKSPACE_OWNER, confidential: false };
  contentOwnerChanged(["t4"]);
  // the order of an account deletion: the roster first, the keys after
  botOwners = {};
  delete owners.t1;
  delete owners.t3;
  eraseContentOwner("p1");
  await reopen();
  await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
  expectSealed(decisions());
  expect(opened(decisions())).toMatchObject([{ summary: "meadow" }, { summary: "meadow passed on" }]);
});

it("clears what waits of an erased person who never had a key", async () => {
  await launch([], [WORKSPACE_OWNER]);
  making = new Promise(() => {}); // their key is never made
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  await flushDecisionLog(DATA_DIR);
  owners = {};
  eraseContentOwner("p1");
  await reopen();
  appendDecision(DATA_DIR, decision("t9", "meadow"));
  await flushDecisionLog(DATA_DIR);
  await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
  expect(opened(decisions())).toMatchObject([{ summary: "meadow" }]);
});

it("gives a waiting line of a deleted conversation its person's key, never the workspace's", async () => {
  await launch(["p1"], [WORKSPACE_OWNER, "p1"]);
  appendDecision(DATA_DIR, decision("t1", "harbor"));
  await flushDecisionLog(DATA_DIR);
  delete owners.t1;
  await reopen();
  await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
  expect(opened(decisions())).toMatchObject([{ summary: "harbor" }]);
  eraseContentOwner("p1");
  expect(opened(decisions()).filter(Boolean)).toEqual([]);
});

// a folder that refuses a write does not stop root, nor Windows
describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a log that cannot be rewritten", () => {
  it("keeps the key it is under until it can be", async () => {
    await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
    appendNative("t1", { dir: "in", source: "test", msg: "harbor" });
    flushNativeLogs();
    owners.t1 = { owner: "p2", confidential: false };
    contentOwnerChanged(["t1"]);
    await reopen();
    chmodSync(NATIVE_DIR, 0o500);
    try {
      expect(eraseContentOwner("p1")).toMatchObject({ keys: 0, waiting: 1 });
      expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }]);
    } finally { chmodSync(NATIVE_DIR, 0o700); }
    expect(eraseContentOwner("p1")).toMatchObject({ keys: 1, waiting: 0 });
    expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }]);
    expect(keyIds(native("t1"))).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
  });

  it("keeps a confidential conversation's earlier key too, across a restart, and drops it once unused", async () => {
    owners.t1 = { owner: "p1", confidential: true };
    await launch(["p1", "p2"], []);
    appendNative("t1", { dir: "in", source: "test", msg: "harbor" });
    flushNativeLogs();
    const [earlier] = keyIds(native("t1"));
    owners.t1 = { owner: "p2", confidential: true };
    chmodSync(NATIVE_DIR, 0o500);
    try { contentOwnerChanged(["t1"]); } finally { chmodSync(NATIVE_DIR, 0o700); }
    expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }]);
    await restart();
    expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }]);
    await runAtRestMigration({ sliceMs: Infinity });
    expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }]);
    expect(keyIds(native("t1"))).toEqual(new Set([sealingKey({ thread: "t1" })!.keyId]));
    expect(contentKeyById(earlier!)).toBe("destroyed");
  });
});

it("keeps a bot's memory for its new owner until it can move", async () => {
  await launch(["p1", "p2"], []);
  const file = join(DATA_DIR, "workspaces", "b1", "MEMORY.md");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "harbor");
  await runAtRestMigration({ sliceMs: Infinity });
  await restart(WORKSPACE_OWNER, "p2");
  botOwners.b1 = "p2";
  contentOwnerChanged([], ["b1"]);
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 1 });
  await restart();
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 0 });
  expect(readAtRestSync(file).toString()).toBe("harbor");
});

it("scrubs decisions in the file, with no key but the one they are under", async () => {
  await launch(["p1", "p2"], []);
  for (let i = 0; i < 20; i++) appendDecision(DATA_DIR, decision(i === 7 ? "t1" : "t3", `harbor ${i}`));
  await flushDecisionLog(DATA_DIR);
  await runAtRestMigration({ sliceMs: Infinity });
  const before = opened(decisions()) as Array<Record<string, unknown>>;
  await restart(WORKSPACE_OWNER, "p2");
  owners.t1 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t1"]);
  expect(await scrubThreadDecisions(DATA_DIR, "t1")).toBe(1);
  expectSealed(decisions());
  await restart();
  const { summary: _summary, ...scrubbed } = before[7]!;
  expect(opened(decisions())).toEqual(before.map((row, i) => (i === 7 ? scrubbed : row)));
  // a row from before encryption is scrubbed where it is
  const plain = { at: new Date().toISOString(), ...decision("t1", "harbor") };
  writeFileSync(decisions(), `${JSON.stringify(plain)}\n`);
  await restart(WORKSPACE_OWNER, "p1", "p2");
  expect(await scrubThreadDecisions(DATA_DIR, "t1")).toBe(1);
  expect(physical(decisions()).map((line) => JSON.parse(line) as unknown)).toEqual([JSON.parse(JSON.stringify({ ...plain, summary: undefined }))]);
});

it("links a decision once it is in its file, in the order written", async () => {
  await launch(["p1"], []);
  appendDecision(DATA_DIR, decision("t1", "one"));
  await flushDecisionLog(DATA_DIR);
  await restart(WORKSPACE_OWNER, "p1");
  appendDecision(DATA_DIR, decision("t1", "two"));
  appendDecision(DATA_DIR, decision("t3", "three"));
  await flushDecisionLog(DATA_DIR);
  expect(readSealedChain(DATA_DIR).entries).toHaveLength(1);
  await reopen();
  appendDecision(DATA_DIR, decision("t1", "four"));
  await vi.waitFor(() => expect(opened(decisions())).toHaveLength(4), { timeout: 2500 });
  await flushDecisionLog(DATA_DIR);
  expect(opened(decisions())).toMatchObject([{ summary: "one" }, { summary: "two" }, { summary: "three" }, { summary: "four" }]);
  expect(readSealedChain(DATA_DIR).entries).toHaveLength(4);
  expect(verifyJournal(readSealedChain(DATA_DIR), sealedDecisionSources(DATA_DIR))).toEqual({ ok: true });
});

it("keeps the rows a log cut to its newest lines still has of a block", async () => {
  await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
  const context = "native/t1.ndjson";
  const rows = plainRows(10);
  const block = sealBlock(sealingKey({ thread: "t1" })!, context, rows.map((row) => JSON.stringify(row)), rows.map(({ at, dir }) => ({ at, dir })));
  writeFileSync(native("t1"), `${block.slice(6).join("\n")}\n`);
  owners.t1 = { owner: "p2", confidential: false };
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 1 });
  await restart("p1");
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 1 });
  await restart();
  expect(eraseContentOwner("p1")).toMatchObject({ waiting: 0 });
  expect(opened(native("t1"))).toEqual(rows.slice(6));
});

describe("an account deletion whose keys have to wait", () => {
  /** The server's own deletion steps over this test's roster; every other store answers nothing. */
  async function deletion() {
    const { createErasePersonDataNow } = await import("../index-leaves/erasePersonDataNow.ts");
    const { createPersonStores } = await import("../index-leaves/personStores.ts");
    const { PendingErasures } = await import("../people/account-erasure-pending.ts");
    const anything: unknown = new Proxy(() => undefined, { get: (_target, name) => (name === "then" || name === Symbol.iterator ? undefined : anything), apply: () => undefined });
    const person: { erasedAt?: number } = {};
    const tasks = (botId: string) => Object.keys(owners).filter((threadId) => botId === "b1" && threadId !== "t2").map((threadId) => ({ threadId, ownerPrincipalId: owners[threadId]!.owner }));
    const given: Record<string, unknown> = {
      DATA_DIR, eraseContentOwner, userSandbox: undefined, personErasures: new Map(), reportBackgroundError: vi.fn(),
      store: { get bots() { return Object.keys(botOwners).map((id) => ({ id })); }, tasks, isConfidentialThread: () => false, bot: () => undefined },
      recordedBotOwner: (bot: { id: string }) => botOwners[bot.id],
      confidentialThreadAttachments: () => [], threadEngineKeys: () => [], stagedFilesOfThread: () => [], personalBrowserProfileIds: () => [], personToolServers: () => [],
      deleteBotWithLifecycle: async (id: string) => { delete botOwners[id]; delete owners.t1; delete owners.t3; return { status: 200 }; },
      planPersonThreadErasure: () => ({ folders: [], attachments: [], files: [] }), sessions: { list: () => [] },
      principals: { byId: () => person, erase: () => { person.erasedAt ??= 1; }, eraseMergedInto: () => undefined, list: () => [] },
      personStores: () => anything,
    };
    const host = new Proxy(given, { get: (target, name: string) => (name in target ? target[name] : anything) });
    const erase = createErasePersonDataNow(() => host) as (id: string) => Promise<unknown>;
    given.deletePersonData = vi.fn((id: string) => erase(id).catch((error: Error) => error.message));
    const stores = createPersonStores(() => host, () => ({}) as never);
    return { erase: given.deletePersonData as (id: string) => Promise<string>, stores, people: () => new PendingErasures(DATA_DIR).people() };
  }

  it("says so, clears what waited in memory, and finishes once the other person's key opens", async () => {
    owners.t2 = { owner: "p2", confidential: false };
    await launch(["p1", "p2"], [WORKSPACE_OWNER, "p2"]);
    owners.t2 = { owner: "p1", confidential: false };
    appendDecision(DATA_DIR, decision("t2", "meadow"));
    appendDecision(DATA_DIR, decision("t1", "harbor"));
    await flushDecisionLog(DATA_DIR);
    owners.t2 = { owner: "p2", confidential: false };
    contentOwnerChanged(["t2"]);
    const { erase, stores, people } = await deletion();
    await stores.eraseAccountsAlreadyErased();
    expect(await erase("p1")).toMatch(/not complete .*content-keys/);
    expect(people()).toEqual(["p1"]);
    expect(opened(decisions())[0]).toMatchObject({ summary: "meadow" });

    await reopen();
    await runAtRestMigration({ sliceMs: Infinity });
    await vi.waitFor(() => expect(erase).toHaveBeenCalledTimes(2));
    expect(opened(decisions())).toMatchObject([{ summary: "meadow" }, null]);
    expect(await erase("p1")).not.toMatch(/content-keys/);
  });

  it("leaves nothing of theirs that waited in memory", async () => {
    owners.t2 = { owner: "p2", confidential: false };
    await launch(["p1", "p2"], [WORKSPACE_OWNER, "p1", "p2"]);
    for (const [threadId, summary] of [["t1", "harbor"], ["t2", "meadow"], ["t3", "harbor again"]] as const) appendDecision(DATA_DIR, decision(threadId, summary));
    await flushDecisionLog(DATA_DIR);
    const { erase } = await deletion();
    await erase("p1");
    expect(owners.t1).toBeUndefined();
    await reopen();
    await vi.waitFor(() => expect(existsSync(decisions())).toBe(true), { timeout: 2500 });
    expect(opened(decisions())).toMatchObject([{ summary: "meadow" }]);
  });
});
