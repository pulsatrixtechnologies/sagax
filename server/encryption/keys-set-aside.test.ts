// A content key that waits to be destroyed is set aside: it seals nothing new,
// opens what it sealed, and goes once everything that stays has left it
// (server/messages/message-db.ts destroyKeysSetAside). An account deletion
// with nothing else left takes only those keys, whatever was made since.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR, NATIVE_DIR } from "../config.ts";
import { appendDecision, decisionFileFor, flushDecisionLog } from "../decision-log.ts";
import { appendNative, flushNativeLogs } from "../drivers/native.ts";
import { createErasePersonDataNow } from "../index-leaves/erasePersonDataNow.ts";
import { createPersonStores } from "../index-leaves/personStores.ts";
import { onContentAtRest } from "../messages/at-rest-listeners.ts";
import { chatFollowups, closeMessageDb, configureContentEncryption, contentKeyById, contentKeyForOwner, contentKeysOf, contentOwnerChanged, eraseContentOwner, insertMessage, readOneMessage, saveChatFollowup, unlockContentKeys } from "../messages/message-db.ts";
import { PendingErasures } from "../people/account-erasure-pending.ts";
import { personGone } from "../people/person-gone.ts";
import { LogReader, readAtRestSync, readKeysBeforeErase, resetAtRestState, runAtRestMigration, sealingKey, setAtRestGrace } from "./content-at-rest.ts";
import { ContentKeyring, ensureContentKeySchema, localKekProvider, WORKSPACE_OWNER, type KekProvider } from "./content-keys.ts";

/** What the deletion's other places answer: the ones that could not be erased. */
let placesLeft: string[] = [];
/** The conversations each try asked those places to erase. */
let placesAsked: string[][] = [];
vi.mock("../people/account-erasure.ts", async (original) => ({ ...(await original() as object), erasePersonPlaces: async (given: { threadIds: Set<string> }) => { placesAsked.push([...given.threadIds]); return [...placesLeft]; } }));

let owners: Record<string, { owner: string; confidential: boolean }> = {};
let botOwners: Record<string, string> = {};
const refused = new Set<string>();
const remote: KekProvider = {
  id: "remote-unit",
  wrap: async (dek) => ({ provider: "remote-unit", ref: "", wrapped: Buffer.from(dek).reverse() }),
  unwrap: async (wrapped, aad) => {
    if ([...refused].some((name) => aad.includes(name))) throw new Error("refused");
    return Buffer.from(wrapped.wrapped).reverse();
  },
};
const configure = (autoMigrate = false) => configureContentEncryption({
  mode: "on", autoMigrate, provider: remote,
  resolveBotOwner: (botId) => botOwners[botId] ?? null,
  resolveOwner: (threadId) => owners[threadId] ?? { owner: WORKSPACE_OWNER, confidential: false, gone: true },
});
const made = (owner: string) => vi.waitFor(() => { const key = contentKeyForOwner(owner); expect(key).not.toBeNull(); return key!.keyId; });
/** A new process on the same folder, where the service refuses `locked`. */
async function restart(locked: readonly string[] = [], autoMigrate = false): Promise<void> {
  closeMessageDb();
  resetAtRestState();
  setAtRestGrace(0);
  refused.clear();
  for (const owner of locked) refused.add(owner);
  configure(autoMigrate);
  await unlockContentKeys();
}

const native = (threadId: string) => join(NATIVE_DIR, `${threadId}.ndjson`);
const decisions = () => decisionFileFor(DATA_DIR, new Date());
const opened = (file: string) => new LogReader(file, undefined, { fromDisk: true }).all(readFileSync(file, "utf8").split("\n").filter(Boolean));
const decide = (threadId: string, summary: string) => appendDecision(DATA_DIR, { threadId, botId: "b1", tool: "Bash", summary, decision: "auto-approved", source: "full-access" });
const say = (threadId: string, id: string, text: string) => insertMessage(threadId, { id, role: "user", kind: "user", text, at: 1 } as unknown as Parameters<typeof insertMessage>[1]);
const stored = () => {
  const db = new DatabaseSync(join(DATA_DIR, "messages.db"), { readOnly: true });
  try { return db.prepare("SELECT id, json, text, sealed IS NOT NULL AS sealed FROM messages ORDER BY id").all() as Array<{ id: string; json: string; text: string | null; sealed: number }>; } finally { db.close(); }
};

beforeEach(async () => {
  closeMessageDb();
  rmSync(DATA_DIR, { recursive: true, force: true });
  for (const dir of [NATIVE_DIR, join(DATA_DIR, "decisions")]) mkdirSync(dir, { recursive: true });
  process.env.SAGAX_MCP_OAUTH_KEY = "cd".repeat(32); // a synthetic vault key, this process only
  resetAtRestState();
  setAtRestGrace(0);
  placesLeft = [];
  placesAsked = [];
  owners = { t1: { owner: "p1", confidential: false }, t2: { owner: "p1", confidential: false } };
  botOwners = { b1: "p1" };
  configure();
  for (const owner of [WORKSPACE_OWNER, "p1", "p2"]) await made(owner);
});
afterEach(async () => {
  await flushDecisionLog(DATA_DIR);
  refused.clear();
  resetAtRestState();
  configureContentEncryption({ mode: "off", autoMigrate: false });
  closeMessageDb();
  delete process.env.SAGAX_MCP_OAUTH_KEY;
});

/** The servers of before: a pass asks nothing of them any more. */
let stopped = () => {};
/** The server's own deletion steps over this test's roster: b1 and t1 are p1's, t2 is on someone else's bot. */
function deletion() {
  const anything: unknown = new Proxy(() => undefined, { get: (_target, name) => (name === "then" || name === Symbol.iterator ? undefined : anything), apply: () => undefined });
  const person: { erasedAt?: number } = {};
  const given: Record<string, unknown> = {
    DATA_DIR, eraseContentOwner, userSandbox: undefined, personErasures: new Map(), reportBackgroundError: vi.fn(),
    store: { get bots() { return Object.keys(botOwners).map((id) => ({ id })); }, tasks: (botId: string) => { const own = { b1: "t1", b7: "t7" }[botId]; return own && owners[own] ? [{ threadId: own, ownerPrincipalId: "p1" }] : []; }, isConfidentialThread: () => false, bot: () => undefined },
    recordedBotOwner: (bot: { id: string }) => botOwners[bot.id],
    confidentialThreadAttachments: () => [], threadEngineKeys: () => [], stagedFilesOfThread: () => [], personalBrowserProfileIds: () => [], personToolServers: () => [],
    deleteBotWithLifecycle: async (id: string) => { delete botOwners[id]; if (id === "b1") delete owners.t1; if (id === "b7") delete owners.t7; return { status: 200 }; },
    planPersonThreadErasure: () => ({ folders: [], attachments: [], files: [] }), sessions: { list: () => [] },
    principals: { byId: () => person, erase: () => { person.erasedAt ??= 1; }, eraseMergedInto: () => undefined, list: () => [] },
    personStores: () => anything,
  };
  stopped();
  stopped = () => { given.personErasures = { has: () => true }; };
  const host = new Proxy(given, { get: (target, name: string) => (name in target ? target[name] : anything) });
  const now = createErasePersonDataNow(() => host) as (id: string) => Promise<{ keysWaiting?: true }>;
  const erase = vi.fn((id: string) => now(id).then((done) => (done.keysWaiting ? "complete, keys waiting" : "complete"), (error: Error) => error.message));
  given.deletePersonData = erase;
  const start = () => createPersonStores(() => host, () => ({}) as never).eraseAccountsAlreadyErased();
  return { person, erase, start, given, host: given as unknown as Parameters<typeof personGone>[0] };
}
/** p1's deletion while p2, who has t2 now, has no key open: only p1's key is left to destroy. */
async function waitingDeletion(autoMigrate = false) {
  decide("t2", "meadow");
  decide("t1", "harbor");
  await flushDecisionLog(DATA_DIR);
  await restart([WORKSPACE_OWNER, "p2"], autoMigrate);
  owners.t2 = { owner: "p2", confidential: false };
  contentOwnerChanged(["t2"]);
  const steps = deletion();
  await steps.start();
  expect(await steps.erase("p1")).toBe("complete, keys waiting");
  return steps;
}
const pending = () => new PendingErasures(DATA_DIR);

describe("a person erased while their key has to wait, then back", () => {
  it.each(["in the same process", "after a restart"])("keeps what they made since, and the earlier key goes, %s", async (when) => {
    const earlier = contentKeyForOwner("p1")!.keyId;
    let { person, start, erase, host } = await waitingDeletion();
    expect([pending().people(), pending().keys()]).toEqual([[], ["p1"]]);
    expect(personGone(host, "p1")).toBe(true);

    delete person.erasedAt; // a verified sign-in
    expect(personGone(host, "p1")).toBe(false);
    botOwners.b7 = "p1";
    owners.t7 = { owner: "p1", confidential: false };
    const next = await made("p1");
    expect(next).not.toBe(earlier);
    say("t7", "m7", "harbor again");
    decide("t7", "harbor again");
    await flushDecisionLog(DATA_DIR);
    appendNative("t7", { dir: "in", source: "test", msg: "harbor again" });
    flushNativeLogs();
    const memory = join(DATA_DIR, "workspaces", "b7", "MEMORY.md");
    mkdirSync(join(memory, ".."), { recursive: true });
    writeFileSync(memory, "harbor again");

    if (when === "after a restart") {
      await restart();
      ({ person, start, erase, host } = deletion());
      await start();
    } else {
      erase.mockClear();
      refused.clear();
      await unlockContentKeys();
    }
    await runAtRestMigration({ sliceMs: Infinity });
    await runAtRestMigration({ sliceMs: Infinity });
    expect(erase).not.toHaveBeenCalled();
    expect(existsSync(join(DATA_DIR, "account-erasures.json"))).toBe(false);
    expect(contentKeyById(earlier)).toBe("destroyed");
    expect(contentKeysOf("p1", true)).toBe(false);
    expect(botOwners).toEqual({ b7: "p1" });
    expect(opened(decisions())).toMatchObject([{ summary: "meadow" }, null, { summary: "harbor again" }]);
    expect(opened(native("t7"))).toMatchObject([{ msg: "harbor again" }]);
    expect(readOneMessage("t7", "m7")?.text).toBe("harbor again");
    expect(readAtRestSync(memory).toString()).toBe("harbor again");
    expect(sealingKey({ thread: "t2" })!.keyId).toBe(contentKeyForOwner("p2")!.keyId);
  });

  it("is erased whole when they ask again", async () => {
    const { person, erase } = await waitingDeletion();
    delete person.erasedAt;
    botOwners.b7 = "p1";
    await made("p1");
    refused.clear();
    await unlockContentKeys();
    expect(await erase("p1")).toBe("complete");
    expect([botOwners, contentKeysOf("p1"), pending().keys()]).toEqual([{}, false, []]);
  });

  /** They came back, made a bot and a conversation, and the other keys open now. */
  async function backAgain(person: { erasedAt?: number }) {
    delete person.erasedAt;
    botOwners.b7 = "p1";
    owners.t7 = { owner: "p1", confidential: false };
    await made("p1");
  }
  async function keysGo() {
    refused.clear();
    await unlockContentKeys();
    await runAtRestMigration({ sliceMs: Infinity });
    await runAtRestMigration({ sliceMs: Infinity });
    expect([contentKeysOf("p1", true), pending().keys()]).toEqual([false, []]);
  }

  it("keeps a second deletion that stopped, once the earlier keys are gone, and the next start finishes it", async () => {
    const { person, erase, given } = await waitingDeletion();
    await backAgain(person);
    given.deleteBotWithLifecycle = async () => { throw new Error("disk full"); };
    expect(await erase("p1")).toBe("disk full");
    await keysGo();
    expect([pending().people(), "b7" in botOwners]).toEqual([["p1"], true]);
    const next = deletion();
    await next.start();
    expect(next.erase).toHaveBeenCalledTimes(1);
    expect([botOwners, pending().people(), existsSync(join(DATA_DIR, "account-erasures.json"))]).toEqual([{}, [], false]);
  });

  it.each(["in the same process", "at the next start"])("runs a second deletion that something else stopped again with its conversations, %s", async (when) => {
    const { person, erase } = await waitingDeletion();
    await backAgain(person);
    placesLeft = ["uploads"];
    expect(await erase("p1")).toMatch(/not erased: uploads, content-keys\)/);
    if (when === "in the same process") placesLeft = [];
    placesAsked = [];
    await keysGo();
    if (when === "at the next start") {
      await vi.waitFor(() => expect(placesAsked).toEqual([["t7"]]));
      await vi.waitFor(() => expect(erase).toHaveBeenCalledTimes(3));
      expect(pending().people()).toEqual(["p1"]);
      placesLeft = [];
      placesAsked = [];
      const next = deletion();
      await next.start();
    }
    await vi.waitFor(() => expect(pending().people()).toEqual([]));
    expect(placesAsked).toEqual([["t7"]]);
  });

  it("answers the provider's notice as done while the keys wait, and a later notice erases what they made since", async () => {
    decide("t2", "meadow");
    await flushDecisionLog(DATA_DIR);
    await restart([WORKSPACE_OWNER, "p2"]);
    owners.t2 = { owner: "p2", confidential: false };
    contentOwnerChanged(["t2"]);
    const { person, given } = deletion();
    const notice = createErasePersonDataNow(() => new Proxy(given, { get: (target, name: string) => (name in target ? target[name] : (given.personStores as () => unknown)()) })) as (id: string) => Promise<unknown>;
    expect(await notice("p1")).toEqual({ bots: 1, threads: 0, keysWaiting: true });
    // the wait is in the server's log, and names nobody
    const logged = vi.mocked(given.reportBackgroundError as (error: Error) => void).mock.calls.map(([error]) => error.message);
    expect(logged).toEqual([expect.stringMatching(/content-keys/)]);
    expect(logged[0]).not.toContain("p1");
    await backAgain(person);
    expect(await notice("p1")).toMatchObject({ bots: 1, keysWaiting: true });
    expect([botOwners, pending().people(), pending().keys()]).toEqual([{}, [], ["p1"]]);
  });
});

it("a deletion that something else stopped runs again whole at the next start", async () => {
  decide("t1", "harbor");
  await flushDecisionLog(DATA_DIR);
  placesLeft = ["uploads"];
  const { erase } = deletion();
  expect(await erase("p1")).toMatch(/not erased: uploads\)/);
  expect([pending().people(), pending().keys()]).toEqual([["p1"], []]);
  placesLeft = [];
  const again = deletion();
  await again.start();
  expect(again.erase).toHaveBeenCalledTimes(1);
  expect(pending().people()).toEqual([]);
});

it("does not go round while an erasure waits: no change is announced, the logs are not read again", async () => {
  appendNative("t2", { dir: "in", source: "test", msg: "meadow" });
  flushNativeLogs();
  saveChatFollowup({ id: "f1", kind: "chat", ownerId: "x", threadId: "t2", payload: { text: "meadow" } } as unknown as Parameters<typeof saveChatFollowup>[0]);
  await restart([WORKSPACE_OWNER, "p1", "p2"], true);
  owners.t2 = { owner: "p2", confidential: false };
  const steps = deletion();
  await steps.start();
  expect(await steps.erase("p1")).toBe("complete, keys waiting");
  await new Promise((resolve) => setTimeout(resolve, 300)); // the pass the erasure itself asked for
  let told = 0;
  let tried = 0;
  const off = onContentAtRest({ changed: () => { told++; }, beforeErase: () => { tried++; return []; } });
  try { await new Promise((resolve) => setTimeout(resolve, 1500)); } finally { off(); }
  expect([told, tried]).toEqual([0, 0]);

  // the follow-up is someone else's: it is still there once the key opens
  refused.clear();
  await unlockContentKeys();
  await vi.waitFor(() => expect(contentKeysOf("p1")).toBe(false), { timeout: 5000 });
  expect(chatFollowups().map((row) => row.payload.text)).toEqual(["meadow"]);
});

describe("a conversation whose earlier key is closed when it changes hands", () => {
  it.each([true, false])("seals what follows under its new owner's key and keeps what came before (confidential: %s)", async (confidential) => {
    owners.t1 = { owner: "p1", confidential };
    say("t1", "m1", "harbor");
    appendNative("t1", { dir: "in", source: "test", msg: "harbor" });
    flushNativeLogs();
    await restart(["p1"]);
    owners.t1 = { owner: "p2", confidential };
    contentOwnerChanged(["t1"]);
    say("t1", "m2", "harbor too");
    appendNative("t1", { dir: "in", source: "test", msg: "harbor too" });
    flushNativeLogs();
    for (const row of stored()) expect([row.id, row.sealed, /harbor/.test(row.json), row.text]).toEqual([row.id, 1, false, null]);
    expect(readFileSync(native("t1"), "utf8")).not.toMatch(/harbor/);
    expect(eraseContentOwner("p1")).toMatchObject({ keys: 0 });

    await restart();
    await runAtRestMigration({ sliceMs: Infinity });
    expect(contentKeysOf("p1")).toBe(false);
    expect(["m1", "m2"].map((id) => readOneMessage("t1", id)?.text)).toEqual(["harbor", "harbor too"]);
    expect(opened(native("t1"))).toMatchObject([{ msg: "harbor" }, { msg: "harbor too" }]);
    expect(stored().map((row) => row.sealed)).toEqual([1, 1]);
  });
});

// a file mode does not stop root, nor Windows
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("an erasure does not open again the logs that were read ahead of it", async () => {
  owners.t2 = { owner: "p2", confidential: false };
  appendNative("t2", { dir: "in", source: "test", msg: "meadow" });
  flushNativeLogs();
  await readKeysBeforeErase("p1");
  chmodSync(native("t2"), 0);
  try { expect(eraseContentOwner("p1")).toMatchObject({ keys: 1, waiting: 0 }); } finally { chmodSync(native("t2"), 0o600); }
  expect(opened(native("t2"))).toMatchObject([{ msg: "meadow" }]);
});

it("takes a database of an earlier release, whose index statements still run on it", () => {
  const db = new DatabaseSync(":memory:");
  const columns = "key_id TEXT PRIMARY KEY, owner TEXT NOT NULL, thread_id TEXT, parent_id TEXT, provider TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', wrapped BLOB NOT NULL, created_at INTEGER NOT NULL";
  const earlier = () => db.exec(`
    CREATE TABLE IF NOT EXISTS content_keys (${columns});
    CREATE UNIQUE INDEX IF NOT EXISTS content_keys_owner ON content_keys(owner) WHERE thread_id IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS content_keys_thread ON content_keys(thread_id) WHERE thread_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS content_keys_retired (${columns}, retired_at TEXT NOT NULL);`);
  earlier();
  ensureContentKeySchema(db);
  ensureContentKeySchema(db);
  const ring = new ContentKeyring(() => db, localKekProvider(() => ({ kind: "key", key: Buffer.alloc(32, 7) })));
  const first = ring.ownerKey("p1")!;
  const own = ring.threadKey("p1", "t1")!;
  ring.setOwnerKeysAside("p1");
  expect(ring.ownerKey("p1")!.keyId).not.toBe(first.keyId);
  expect(ring.threadKey("p1", "t1")!.keyId).not.toBe(own.keyId);
  expect(ring.keysSetAside()).toEqual([{ keyId: first.keyId, threadId: null, erased: "p1" }, { keyId: own.keyId, threadId: "t1", erased: "p1" }]);
  expect(ring.key(own.keyId)).toMatchObject({ keyId: own.keyId });
  earlier();
  db.close();
});
