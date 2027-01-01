// The migration's pass over sealed logs (server/encryption/content-at-rest.ts):
// a line appended while a log is rewritten is kept, the decision chain stays
// a plain file its readers read whole, a bot's own log follows the bot at a
// change of hands, a row whose key is there leaves a block it shared with a
// row that still waits, and a line appended while its key is missing asks for
// the pass that gives it its key.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR, NATIVE_DIR } from "../config.ts";
import { appendDecision, decisionFileFor, flushDecisionLog, readDecisionRange, readSealedChain } from "../decision-log.ts";
import { appendNative, flushNativeLogs } from "../drivers/native.ts";
import { flushMemoryJournal, journalFile, JOURNAL_DIR, readMemoryJournal, recordMemoryChange, resetMemoryJournalState } from "../memory/memory-journal.ts";
import { closeMessageDb, configureContentEncryption, contentKeyForOwner, contentOwnerChanged, eraseContentOwner, unlockContentKeys } from "../messages/message-db.ts";
import { LogReader, logContext, migrateLogFileSync, resetAtRestState, runAtRestMigration, sealLogLine, sealingKey, setAtRestGrace } from "./content-at-rest.ts";
import { parseBlockLine, sealBlock } from "./content-file-crypto.ts";
import { WORKSPACE_OWNER, type KekProvider } from "./content-keys.ts";

const P1 = "person-one-fixture";
const P2 = "person-two-fixture";
const MARK = "QZX~";
let owners: Record<string, { owner: string; confidential: boolean }> = {};
let botOwners: Record<string, string> = {};
/** Owners whose key the key service refuses at an unlock. */
const refused = new Set<string>();
/** Owners whose key the key service is still making. */
const making = new Map<string, Promise<void>>();
/** Owners whose key the key service fails to make, once. */
const failsOnce = new Set<string>();
const remote: KekProvider = {
  id: "test-remote",
  wrap: async (dek, aad) => {
    for (const name of failsOnce) if (aad.includes(name)) { failsOnce.delete(name); throw new Error("not made"); }
    for (const [name, wait] of making) if (aad.includes(name)) await wait;
    return { provider: "test-remote", ref: aad.toString("base64"), wrapped: Buffer.from(dek).reverse() };
  },
  unwrap: async (wrapped, aad) => {
    if ([...refused].some((name) => aad.includes(name))) throw new Error("refused");
    return Buffer.from(wrapped.wrapped).reverse();
  },
};
const configure = (autoMigrate = false) => configureContentEncryption({
  mode: "on", autoMigrate, provider: remote,
  resolveBotOwner: (botId) => botOwners[botId] ?? WORKSPACE_OWNER,
  resolveOwner: (threadId) => owners[threadId] ?? { owner: WORKSPACE_OWNER, confidential: false },
});
async function keysOf(...people: string[]): Promise<void> {
  for (const owner of [WORKSPACE_OWNER, ...people]) {
    contentKeyForOwner(owner);
    await vi.waitFor(() => expect(contentKeyForOwner(owner)).not.toBeNull());
  }
}
/** A new launch on which the key service refuses these people's keys. */
async function launchWithout(...locked: string[]): Promise<void> {
  for (const owner of locked) refused.add(owner);
  closeMessageDb();
  configure();
  expect((await unlockContentKeys()).failed).toBe(locked.length);
}

const physical = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
const opened = (file: string) => new LogReader(file, undefined, { fromDisk: true }).all(physical(file));
const workspaceKey = () => sealingKey({ owner: WORKSPACE_OWNER })!.keyId;
const blocks = (file: string) => physical(file).map((line) => parseBlockLine(line)?.last).filter((last) => last !== null && last !== undefined);
/** Whose key each block of a file is under. */
const keyNames = (file: string) => blocks(file).map((last) => {
  const id = last!.keyId;
  return id === workspaceKey() ? "workspace" : id === contentKeyForOwner(P1)?.keyId ? "p1" : id === contentKeyForOwner(P2)?.keyId ? "p2" : "another";
});
/** The decision rows of a file as "conversation:key", from each block's clear fields. */
const rowKeys = (file: string) => blocks(file).flatMap((last) => (JSON.parse(last!.projection) as Array<{ threadId: string }>).map((row) => {
  const id = last!.keyId;
  return `${row.threadId}:${id === workspaceKey() ? "workspace" : id === contentKeyForOwner(P1)?.keyId ? "p1" : id === contentKeyForOwner(P2)?.keyId ? "p2" : "another"}`;
}));
/** Every file under the data folder that holds the marker in the clear. */
function plainHits(): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (readFileSync(path).includes(MARK)) hits.push(path.slice(DATA_DIR.length + 1));
    }
  };
  walk(DATA_DIR);
  return hits;
}
const decisions = () => decisionFileFor(DATA_DIR, new Date());
const decision = (threadId: string, summary: string) => ({ threadId, botId: "b1", tool: "Bash", summary, decision: "auto-approved" as const, source: "full-access" as const });
const chainFile = () => join(DATA_DIR, "decisions", "chain.ndjson");

beforeEach(() => {
  closeMessageDb();
  rmSync(DATA_DIR, { recursive: true, force: true });
  for (const dir of [NATIVE_DIR, JOURNAL_DIR, join(DATA_DIR, "decisions")]) mkdirSync(dir, { recursive: true });
  process.env.SAGAX_MCP_OAUTH_KEY = "c3".repeat(32); // synthetic, this process only
  resetAtRestState();
  resetMemoryJournalState();
  setAtRestGrace(0);
  owners = {};
  botOwners = {};
  configure();
});
afterEach(async () => {
  await flushDecisionLog(DATA_DIR);
  refused.clear();
  making.clear();
  failsOnce.clear();
  resetAtRestState();
  configureContentEncryption({ mode: "off", autoMigrate: false });
  closeMessageDb();
  delete process.env.SAGAX_MCP_OAUTH_KEY;
});

describe("a line appended while the migration rewrites its log", () => {
  it("is never lost, whenever in the rewrite it lands", async () => {
    owners = Object.fromEntries(Array.from({ length: 24 }, (_, round) => [`race-${round}`, { owner: P1, confidential: false }]));
    await keysOf(P1);
    const lost: string[] = [];
    let appendedMeanwhile = 0;
    let rewritten = 0;
    for (let round = 0; round < 24; round++) {
      const thread = `race-${round}`;
      const file = join(NATIVE_DIR, `${thread}.ndjson`);
      const expected: string[] = [];
      const add = () => {
        const text = `L-${expected.length}`;
        appendNative(thread, { dir: "out", source: "test", msg: { text } });
        expected.push(text);
      };
      for (let i = 0; i < 400; i++) add();
      flushNativeLogs();
      // a writer that adds a line at every turn of the event loop, on each of its phases
      let done = false;
      const pass = runAtRestMigration().then((result) => { done = true; return result; });
      const each = async (wait: () => Promise<unknown>) => { while (!done) { add(); appendedMeanwhile++; await wait(); } };
      await Promise.all([
        each(() => new Promise((resolve) => setImmediate(resolve))),
        each(() => new Promise((resolve) => setTimeout(resolve, 0))),
        each(() => new Promise((resolve) => { try { statSync(file); } catch { /* gone */ } queueMicrotask(() => setImmediate(resolve)); })),
      ]);
      rewritten += (await pass).logs;
      const got = new Set((opened(file) as Array<{ msg?: { text: string } } | null | undefined>).map((row) => row?.msg?.text ?? "?"));
      lost.push(...expected.filter((text) => !got.has(text)).map((text) => `${thread} ${text}`));
      // once the writer is quiet the log is gathered, whole and in order
      await runAtRestMigration({ sliceMs: Infinity });
      expect((opened(file) as Array<{ msg?: { text: string } }>).map((row) => row.msg?.text)).toEqual(expected);
      expect(physical(file).every((line) => line.startsWith('{"sb":"'))).toBe(true);
    }
    expect(appendedMeanwhile).toBeGreaterThan(24);
    expect([lost, rewritten >= 0]).toEqual([[], true]);
  }, 300_000);
});

describe("the chain of the decision log", () => {
  it("stays a plain file through the migration, and goes on from its last link", async () => {
    await keysOf();
    appendDecision(DATA_DIR, decision("t1", "one"));
    appendDecision(DATA_DIR, decision("t1", "two"));
    await flushDecisionLog(DATA_DIR);
    const before = physical(chainFile());
    await runAtRestMigration({ sliceMs: Infinity });
    // the rows are sealed, the chain is not: by the pass, by a rewrite at a change of hands, or by a writer
    expect(physical(decisions()).every((line) => line.startsWith('{"sb":"'))).toBe(true);
    expect(physical(chainFile())).toEqual(before);
    migrateLogFileSync(chainFile());
    expect(physical(chainFile())).toEqual(before);
    expect(sealLogLine(chainFile(), { hash: "h" })).toBe('{"hash":"h"}');
    appendDecision(DATA_DIR, decision("t1", "three"));
    await flushDecisionLog(DATA_DIR);
    await runAtRestMigration({ sliceMs: Infinity });
    const links = readSealedChain(DATA_DIR).entries;
    expect(links.map((link) => link.prev)).toEqual([links[0]!.prev, links[0]!.hash, links[1]!.hash]);
    expect(physical(chainFile()).map((line) => JSON.parse(line) as unknown)).toEqual(links);
  });

  it("is read whole when an earlier migration sealed it, and that migration's work is undone", async () => {
    await keysOf();
    appendDecision(DATA_DIR, decision("t1", "one"));
    appendDecision(DATA_DIR, decision("t1", "two"));
    await flushDecisionLog(DATA_DIR);
    const before = physical(chainFile());
    // as an earlier release left it: its links sealed under the workspace's key, like decision rows
    writeFileSync(chainFile(), `${sealBlock(sealingKey({ owner: WORKSPACE_OWNER })!, logContext(chainFile()), before, before.map(() => ({}))).join("\n")}\n`);
    expect(physical(chainFile()).every((line) => line.startsWith('{"sb":"'))).toBe(true);
    // its readers open it: every link is read, and the next link follows the last one
    expect(readSealedChain(DATA_DIR).entries).toEqual(before.map((line) => JSON.parse(line) as unknown));
    appendDecision(DATA_DIR, decision("t1", "three"));
    await flushDecisionLog(DATA_DIR);
    const links = readSealedChain(DATA_DIR).entries;
    expect(links.map((link) => link.prev)).toEqual([links[0]!.prev, links[0]!.hash, links[1]!.hash]);
    // and the next pass makes the file plain again
    expect((await runAtRestMigration({ sliceMs: Infinity })).logs).toBeGreaterThan(0);
    expect(physical(chainFile()).map((line) => JSON.parse(line) as unknown)).toEqual(links);
    expect((await runAtRestMigration({ sliceMs: Infinity })).logs).toBe(0);
  });
});

describe("a bot's memory journal when the bot changes hands", () => {
  /** What its rows open to, oldest first: the text each change brought. */
  const rows = () => readMemoryJournal("b1").map((row) => new RegExp(`${MARK}[a-z ]+`).exec(row.diff)?.[0]).reverse();
  const change = async (after: string) => {
    recordMemoryChange("b1", { path: "MEMORY.md", actor: "person", via: "test", before: "x", after });
    await flushMemoryJournal("b1");
  };

  it("takes the new owner's key at once, so the earlier owner's erasure leaves it readable", async () => {
    botOwners = { b1: P1 };
    await keysOf(P1, P2);
    await change(`${MARK}before the move`);
    expect(keyNames(journalFile("b1"))).toEqual(["p1"]);
    botOwners.b1 = P2;
    contentOwnerChanged([], ["b1"]);
    expect([keyNames(journalFile("b1")), plainHits()]).toEqual([["p2"], []]);
    await change(`${MARK}after the move`);
    // the earlier owner is erased before any pass of the migration
    eraseContentOwner(P1);
    expect(rows()).toEqual([`${MARK}before the move`, `${MARK}after the move`]);
    expect([[...new Set(keyNames(journalFile("b1")))], plainHits()]).toEqual([["p2"], []]);
  });

  it("waits under the workspace's key while the new owner's key is being made, never under the earlier owner's", async () => {
    botOwners = { b1: P1 };
    await keysOf(P1);
    await change(`${MARK}before the move`);
    let made = () => {};
    making.set(P2, new Promise((resolve) => { made = resolve; }));
    botOwners.b1 = P2;
    contentOwnerChanged([], ["b1"]);
    expect([keyNames(journalFile("b1")), plainHits()]).toEqual([["workspace"], []]);
    await change(`${MARK}after the move`);
    eraseContentOwner(P1);
    expect(rows()).toEqual([`${MARK}before the move`, `${MARK}after the move`]);
    made();
    await vi.waitFor(() => expect(contentKeyForOwner(P2)).not.toBeNull());
    await runAtRestMigration({ sliceMs: Infinity });
    expect([[...new Set(keyNames(journalFile("b1")))], rows(), plainHits()]).toEqual([["p2"], [`${MARK}before the move`, `${MARK}after the move`], []]);
  });
});

describe("a block under the workspace's key that holds rows of two conversations", () => {
  it("lets the row whose key is there take it, while the other goes on waiting, and is not rewritten again", async () => {
    await keysOf(P1, P2);
    await launchWithout(P1);
    const rows = [decision("tx", `${MARK}x1`), decision("ty", `${MARK}y1`), decision("tx", `${MARK}x2`)].map((row, index) => ({ at: `2026-12-25T12:00:0${index}.000Z`, ...row }));
    const projection = (row: (typeof rows)[number]) => ({ at: row.at, threadId: row.threadId, botId: row.botId, decision: row.decision, source: row.source });
    // an earlier block of the same file holds no row whose key is there: one of tx, and one of a conversation that
    // is gone (the workspace's own). Both conversations waited in the next one: tx is of a person whose key is
    // refused on this launch, ty of one whose key is there
    const earlier = [decision("tx", `${MARK}x0`), decision("gone", `${MARK}g0`)].map((row, index) => ({ at: `2026-12-25T11:00:0${index}.000Z`, ...row }));
    const file = decisionFileFor(DATA_DIR, new Date(rows[0]!.at));
    const block = (list: typeof rows) => sealBlock(sealingKey({ owner: WORKSPACE_OWNER })!, logContext(file), list.map((row) => JSON.stringify(row)), list.map(projection));
    const waitingOnly = block(earlier);
    writeFileSync(file, `${[...waitingOnly, ...block(rows)].join("\n")}\n`);
    owners = { tx: { owner: P1, confidential: false }, ty: { owner: P2, confidential: false } };
    const first = await runAtRestMigration({ sliceMs: Infinity });
    expect([first.logs, first.locked > 0]).toEqual([1, true]);
    expect(rowKeys(file).sort()).toEqual(["gone:workspace", "tx:workspace", "tx:workspace", "tx:workspace", "ty:p2"]);
    expect([opened(file), plainHits()]).toEqual([[...earlier, ...rows], []]);
    // the block that only waits is copied as it is
    expect(physical(file).slice(0, waitingOnly.length)).toEqual(waitingOnly);
    // the rows that still wait are left as they are: no rewrite at each look
    const bytes = readFileSync(file);
    const again = await runAtRestMigration({ sliceMs: Infinity });
    expect([again.logs, again.locked > 0, readFileSync(file).equals(bytes)]).toEqual([0, true, true]);
    // their key opens: they take it
    refused.delete(P1);
    await unlockContentKeys();
    await runAtRestMigration({ sliceMs: Infinity });
    expect(rowKeys(file).sort()).toEqual(["gone:workspace", "tx:p1", "tx:p1", "tx:p1", "ty:p2"]);
    expect([opened(file), plainHits()]).toEqual([[...earlier, ...rows], []]);
    const range = { from: new Date("2026-12-25T00:00:00.000Z"), to: new Date("2026-12-26T00:00:00.000Z") };
    expect(readDecisionRange(DATA_DIR, range).map((row) => row.summary).sort()).toEqual([...earlier, ...rows].map((row) => row.summary).sort());
  });

  it("stays byte for byte while none of its rows has its key", async () => {
    await keysOf(P1, P2);
    await launchWithout(P1, P2);
    const rows = [decision("tx", `${MARK}x1`), decision("ty", `${MARK}y1`)].map((row, index) => ({ at: `2026-12-25T12:00:0${index}.000Z`, ...row }));
    writeFileSync(decisions(), `${sealBlock(sealingKey({ owner: WORKSPACE_OWNER })!, logContext(decisions()), rows.map((row) => JSON.stringify(row)), rows.map((row) => ({ at: row.at, threadId: row.threadId, botId: row.botId, decision: row.decision, source: row.source }))).join("\n")}\n`);
    owners = { tx: { owner: P1, confidential: false }, ty: { owner: P2, confidential: false } };
    const bytes = readFileSync(decisions());
    const pass = await runAtRestMigration({ sliceMs: Infinity });
    expect([pass.logs, pass.locked > 0, readFileSync(decisions()).equals(bytes)]).toEqual([0, true, true]);
  });
});

describe("a line appended while its key is missing", () => {
  it("asks for the pass that gives it its key: nothing else does when the key could not be made", async () => {
    owners = { t1: { owner: P1, confidential: false } };
    await keysOf();
    // the server's own timers run the migration here, as in production
    configure(true);
    await unlockContentKeys();
    // the passes those two asked for have run on an empty folder: from here on only the line can ask for one
    await runAtRestMigration({ sliceMs: Infinity });
    await new Promise((resolve) => setTimeout(resolve, 300));
    // the key service fails to make this person's key at the first ask, and nothing is written after this line
    failsOnce.add(P1);
    const file = join(NATIVE_DIR, "t1.ndjson");
    appendNative("t1", { dir: "out", source: "test", msg: { text: `${MARK}waits` } });
    flushNativeLogs();
    expect([blocks(file).map((last) => last!.keyId === workspaceKey()), plainHits()]).toEqual([[true], []]);
    // the pass the line asked for asks for the key again, and the line takes it (the wait itself never asks for
    // that key: it only reads which key the block is under)
    await vi.waitFor(() => expect(blocks(file).map((last) => last!.keyId === workspaceKey())).toEqual([false]), { timeout: 20_000, interval: 50 });
    expect(keyNames(file)).toEqual(["p1"]);
    expect((opened(file) as Array<{ msg: { text: string } }>).map((row) => row.msg.text)).toEqual([`${MARK}waits`]);
    expect(plainHits()).toEqual([]);
  }, 30_000);
});
