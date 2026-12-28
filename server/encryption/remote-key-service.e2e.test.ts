// Sealed logs on a real server whose key-encryption key is a service outside
// its process (docs/content-encryption.md, "azure-keyvault"): the service
// cannot make a new person's key yet, refuses a person's key at a start, is
// down at a start and comes back, and the server is killed while it re-seals
// a log. No log takes a plain line, and no line is lost. (With no key at
// all a turn fails before it writes one; other writers are not driven here.)
//
// The service is a stand-in (server/testing/fake-key-vault.ts) reached over
// https by the server's own Key Vault provider. It is not Azure Key Vault.
import { createSecretKey, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startFakeKeyVault, type FakeKeyVault } from "../testing/fake-key-vault.ts";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";
import { keyAad, open } from "./content-crypto.ts";
import { BLOCK_PREFIX, openBlock, parseBlockLine, sealBlock, type FileKey } from "./content-file-crypto.ts";

const ada = { sub: "remote-key-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const grace = { sub: "remote-key-member-fixture", email: "grace@example.test", name: "Grace", preferred_username: "grace", role: "employee" } as const;
const WORKSPACE = "@workspace";
/** A start waits for the key service: slow hosts and a slow service both count. */
const START_MS = 300_000;
/** What a slow service takes to answer one wrap or unwrap. */
const SLOW_MS = 400;
const LOG_FOLDERS = ["events", "native", "decisions", "memory-journal"] as const;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface KeyRow { key_id: string; owner: string; thread_id: string | null; parent_id: string | null; wrapped: Uint8Array }

/** The server's content keys, opened by the test through the service. */
async function contentKeys(data: string, vault: FakeKeyVault): Promise<Map<string, FileKey>> {
  const db = new DatabaseSync(join(data, "messages.db"), { readOnly: true });
  let rows: KeyRow[];
  try { rows = db.prepare("SELECT key_id, owner, thread_id, parent_id, wrapped FROM content_keys ORDER BY parent_id IS NOT NULL").all() as unknown as KeyRow[]; } finally { db.close(); }
  const raw = new Map<string, Buffer>();
  const keys = new Map<string, FileKey>();
  for (const row of rows) {
    const parent = row.parent_id ? raw.get(row.parent_id) : undefined;
    const bytes = row.parent_id ? (parent ? open(parent, row.wrapped, keyAad(row.key_id, row.owner, row.thread_id)) : null) : await vault.unwrap(row.wrapped);
    if (!bytes) continue;
    raw.set(row.key_id, bytes);
    keys.set(row.key_id, { keyId: row.key_id, owner: row.owner, dek: createSecretKey(bytes) });
  }
  return keys;
}
const ownerKeyId = (keys: Map<string, FileKey>, owner: string) => [...keys.values()].find((key) => key.owner === owner)?.keyId;

/** Every line of every sealed log, hidden copies of a rewrite included (the seal chain holds no content and is not sealed). */
function logLines(data: string) {
  return LOG_FOLDERS.flatMap((folder) => {
    const dir = join(data, folder);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((name) => name !== "chain.ndjson" && /\.ndjson/.test(name)).flatMap((name) => {
      let text = "";
      try { text = readFileSync(join(dir, name), "utf8"); } catch { /* replaced meanwhile */ }
      const file = `${folder}/${name}`;
      const lines = text.split("\n");
      return lines.map((line, index) => ({ file, line, index, tail: index === lines.length - 1 })).filter((row) => row.line);
    });
  });
}
const plainLines = (data: string) => logLines(data).filter(({ line }) => parseBlockLine(line) === null);
const blocksOf = (data: string, file: string) => logLines(data).filter((row) => row.file === file).map(({ line }) => parseBlockLine(line)?.last).filter((last) => last !== null && last !== undefined);

/** What the logs open to, file by file, with the keys of the test: a line that does not open throws. */
function opened(data: string, keys: Map<string, FileKey>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { file, line } of logLines(data)) {
    if (file.includes(".sgx-tmp")) continue;
    const lines = out.get(file) ?? [];
    out.set(file, lines);
    const block = parseBlockLine(line);
    if (!block) { lines.push(line); continue; }
    if (!block.last) continue;
    const key = keys.get(block.last.keyId);
    if (!key) throw new Error(`${file}: a block under a key the test cannot open (${block.last.keyId})`);
    lines.push(...openBlock(key, file, block.blockId, block.last));
  }
  return out;
}

/** An append can span reads. Accept an unfinished tail only once the same
 * physical line grows into a valid block. A replacement, disappearance or
 * fragment still pending at the end counts against the assertion. */
function plainLineMonitor() {
  let pending = new Map<string, string>();
  let plain = 0;
  return {
    scan(rows: ReturnType<typeof logLines>) {
      const next = new Map<string, string>();
      let count = 0;
      for (const { file, line, index, tail } of rows) {
        const position = `${file}:${index}`;
        const prefix = pending.get(position);
        if (prefix && line.startsWith(prefix)) pending.delete(position);
        if (parseBlockLine(line)) continue;
        if (tail && (line.startsWith(BLOCK_PREFIX) || BLOCK_PREFIX.startsWith(line))) next.set(position, line);
        else count++;
      }
      plain = Math.max(plain, count + pending.size);
      pending = next;
    },
    count: () => Math.max(plain, pending.size),
  };
}

it("accepts only a sealed continuation of an unfinished log line", () => {
  const file = "events/.demo.ndjson.copy.sgx-tmp";
  const key = { keyId: "demo", owner: "demo", dek: createSecretKey(Buffer.alloc(32)) };
  const [block] = sealBlock(key, "events/demo.ndjson", ["demo"], [{}]);
  const fragment = block!.slice(0, -8);
  const row = (line: string, tail = false) => ({ file, index: 0, line, tail });
  const observed = (...scans: ReturnType<typeof logLines>[]) => {
    const monitor = plainLineMonitor();
    for (const rows of scans) monitor.scan(rows);
    return monitor.count();
  };
  const partial = [row(fragment, true)];
  const complete = [row(block!)];
  expect(observed(partial, partial, complete)).toBe(0);
  expect(observed(partial)).toBe(1);
  expect(observed(partial, [])).toBe(1);
  expect(observed(partial, [{ ...row(block!), index: 1 }])).toBe(1);
  expect(observed([row(fragment)], complete)).toBe(1);
  expect(observed([row('{"text":"demo"}', true)], complete)).toBe(1);
});

/** Reads the logs, hidden copies included, throughout the operation. */
async function watching<T>(data: string, work: () => Promise<T>): Promise<{ result: T; plain: number; reads: number }> {
  const monitor = plainLineMonitor();
  let reads = 0;
  let done = false;
  const loop = (async () => {
    while (!done) {
      monitor.scan(logLines(data));
      reads++;
      await sleep(10);
    }
  })();
  try {
    const result = await work();
    monitor.scan(logLines(data));
    return { result, plain: monitor.count(), reads };
  } finally { done = true; await loop; }
}

describe.skipIf(process.platform === "win32")("sealed logs with a key service outside the server", () => {
  let vault: FakeKeyVault;
  let org: OrgServer;
  let scratch = "";
  let data = "";
  let auth: Auth;
  let bot: { id: string; threadId: string };
  /** The person the tests follow (her principal id), who joins after the server's first start. */
  let person = "";
  /** For a failure's message: the keys, the conversation's key and what the server said about them. */
  const state = (threadId?: string) => {
    const db = new DatabaseSync(join(data, "messages.db"), { readOnly: true });
    try {
      const keys = db.prepare("SELECT key_id, owner, thread_id FROM content_keys").all();
      const bound = threadId ? db.prepare("SELECT key_id FROM thread_keys WHERE thread_id = ?").get(threadId) : undefined;
      return `${JSON.stringify({ keys, bound })}\n${org.log().split("\n").filter((line) => /encrypt|content key|at rest|sealed|migrat/i.test(line)).slice(-20).join("\n")}\n${org.log().slice(-1500)}`;
    } finally { db.close(); }
  };

  const startServer = (personal?: true) => startOrgServer({
    user: ada, ...(personal ? { personal } : { directory: [ada] }), prefix: "remote-key-e2e-", startMs: START_MS,
    env: { ...vault.env, SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key", SAGAX_CONTENT_AT_REST_GRACE_MS: "100" },
    instances: {
      claude: {
        driver: "claudeAgent", access: "api",
        environment: { FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([{ name: "Bash", input: { command: "ls" }, output: "notes.md" }]) },
        config: { cli: fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url)), fullAuto: true, requireApiKey: true },
      },
    },
  });
  const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
  const busy = async (server: OrgServer, who?: Auth) => ((await server.api("GET", "/api/bots", who)).body.bots as Array<{ id: string; busy?: boolean }> | undefined)?.some((row) => row.busy === true) ?? false;
  /** One turn with a tool call in a conversation, to its end. */
  async function turn(server: OrgServer, botId: string, threadId: string, who?: Auth): Promise<number> {
    // The bot can go idle before the event bus finishes its disk append.
    // A reused thread may already contain completed turns from before a restart.
    const completed = () => blocksOf(join(server.home, ".sagax"), `events/${threadId}.ndjson`)
      .flatMap((block) => JSON.parse(block!.projection) as Array<{ type: string }>)
      .filter((event) => event.type === "turn.completed").length;
    const previous = completed();
    const sent = await server.api("POST", `/api/bots/${botId}/messages`, who, { threadId, sendId: randomUUID(), text: "List the folder" });
    if (sent.status >= 300) return sent.status;
    await expect.poll(completed, { timeout: 90_000 }).toBeGreaterThan(previous);
    await expect.poll(() => busy(server, who), { timeout: 90_000 }).toBe(false);
    return sent.status;
  }
  const workspaceKeyStored = (dir: string) => {
    if (!existsSync(join(dir, "messages.db"))) return false;
    const db = new DatabaseSync(join(dir, "messages.db"), { readOnly: true });
    try { return Boolean(db.prepare("SELECT 1 FROM content_keys WHERE owner = ? AND thread_id IS NULL").get(WORKSPACE)); } catch { return false; } finally { db.close(); }
  };

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "remote-key-vault-"));
    vault = await startFakeKeyVault(scratch);
    org = await startServer();
    data = join(org.home, ".sagax");
    for (const deadline = Date.now() + 60_000; !workspaceKeyStored(data);) {
      if (Date.now() > deadline) throw new Error(`the workspace's key was never made:\n${org.log().slice(-2000)}`);
      await sleep(200);
    }
  }, 420_000);
  afterAll(async () => {
    await org?.close();
    await vault?.kill();
    if (scratch) await removeTempDir(scratch);
  });

  it("keeps a new person's lines sealed while the service cannot make their key, then gives them that key", async () => {
    // the service is slow, opens keys and makes none: the key of a person who joins now stays "being made"
    await vault.set({ refuseWraps: true, delayMs: SLOW_MS });
    const admin = await org.signIn(ada);
    org.idp.directoryPeople = [ada, grace].map((user) => org.idp.personOf(user));
    await expect.poll(async () => {
      const people = (await org.api("GET", "/api/org/directory", admin)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return (person = people?.find((row) => row.login === "grace")?.principalId ?? "");
    }, { timeout: 60_000, interval: 500 }).not.toBe("");
    const seen = await watching(data, async () => {
      auth = await org.signIn(grace);
      bot = (await org.api("POST", "/api/bots", auth, { name: "Scout", ...model })).body.bot as { id: string; threadId: string };
      expect((await org.api("PATCH", `/api/bots/${bot.id}`, auth, model)).status).toBe(200);
      expect(await turn(org, bot.id, bot.threadId, auth)).toBe(202);
    });
    expect([seen.plain, plainLines(data)], state(bot.threadId)).toEqual([0, []]);
    const waiting = await contentKeys(data, vault);
    expect([...waiting.values()].filter((key) => key.owner === person)).toEqual([]);
    // every line is there, under the workspace's key
    const workspace = ownerKeyId(waiting, WORKSPACE);
    expect(new Set([...blocksOf(data, `events/${bot.threadId}.ndjson`), ...blocksOf(data, `native/${bot.threadId}.ndjson`)].map((last) => last!.keyId))).toEqual(new Set([workspace]));
    const before = opened(data, waiting);
    expect(before.get(`events/${bot.threadId}.ndjson`)!.length).toBeGreaterThan(2);
    expect(before.get(`native/${bot.threadId}.ndjson`)!.length).toBeGreaterThan(0);

    // the service makes keys again, slowly: no restart, the pass the lines asked for moves them
    const moved = await watching(data, async () => {
      await vault.set({ delayMs: SLOW_MS });
      await expect.poll(async () => {
        const own = ownerKeyId(await contentKeys(data, vault), person);
        const decisions = logLines(data).filter((row) => row.file.startsWith("decisions/")).map(({ line }) => parseBlockLine(line)?.last).filter((last) => last?.projection.includes(bot.threadId));
        return Boolean(own) && [...blocksOf(data, `events/${bot.threadId}.ndjson`), ...blocksOf(data, `native/${bot.threadId}.ndjson`), ...decisions].every((last) => last!.keyId === own);
      }, { timeout: 120_000, interval: 500, message: state(bot.threadId) }).toBe(true);
    });
    expect([moved.plain, plainLines(data)]).toEqual([0, []]);
    const after = opened(data, await contentKeys(data, vault));
    for (const [file, lines] of before) expect(after.get(file)!.slice(0, lines.length), file).toEqual(lines);
  }, 420_000);

  it("takes no plain line when the service refuses the person's key at a start, and their conversation takes that key at the next", async () => {
    const keysBefore = await contentKeys(data, vault);
    const own = keysBefore.get(ownerKeyId(keysBefore, person)!)!;
    const linesBefore = opened(data, keysBefore);
    // every key but the first one it wrapped (the workspace's) is refused on this launch
    await vault.set({ refuse: Array.from({ length: 64 }, (_unused, index) => index + 1) });
    await org.restart("SIGTERM");
    expect((await vault.stats()).refused).toBeGreaterThan(0);
    let thread = "";
    const seen = await watching(data, async () => {
      // a new conversation: nothing of it is sealed under the refused key yet
      const made = await org.api("POST", `/api/bots/${bot.id}/tasks`, auth, { title: "While the key is refused" });
      expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
      thread = made.body.task.threadId as string;
      // the server takes the message; the turn cannot keep its words under the person's key
      expect((await org.api("POST", `/api/bots/${bot.id}/messages`, auth, { threadId: thread, sendId: randomUUID(), text: "List the folder" })).status).toBe(202);
      await sleep(5_000);
      await expect.poll(() => busy(org, auth), { timeout: 90_000 }).toBe(false);
    });
    // whatever it wrote: no plain line, and nothing of that conversation under another key than the workspace's
    expect([seen.plain, plainLines(data)], state(thread)).toEqual([0, []]);
    const workspace = ownerKeyId(keysBefore, WORKSPACE);
    for (const folder of ["events", "native"]) expect([...new Set(blocksOf(data, `${folder}/${thread}.ndjson`).map((last) => last!.keyId))].filter((keyId) => keyId !== workspace), folder).toEqual([]);
    const during = opened(data, keysBefore);
    for (const [file, lines] of linesBefore) expect(during.get(file)!.slice(0, lines.length), file).toEqual(lines);

    // the service opens the key again at the next start: the conversation works, under the person's key
    await vault.set({});
    const back = await watching(data, async () => {
      await org.restart("SIGTERM");
      expect(await turn(org, bot.id, thread, auth)).toBe(202);
      await expect.poll(() => [...new Set(blocksOf(data, `events/${thread}.ndjson`).map((last) => last!.keyId))], { timeout: 120_000, interval: 500, message: state(thread) }).toEqual([own.keyId]);
    });
    expect([back.plain, plainLines(data)]).toEqual([0, []]);
    const after = opened(data, await contentKeys(data, vault));
    for (const [file, lines] of during) expect(after.get(file)!.slice(0, lines.length), file).toEqual(lines);
    expect(after.get(`events/${thread}.ndjson`)!.length).toBeGreaterThan(2);
  }, 900_000);

  it("takes no plain line while the service is down at a start, and loses none", async () => {
    const keysBefore = await contentKeys(data, vault);
    const linesBefore = opened(data, keysBefore);
    await vault.kill();
    await org.restart("SIGTERM");
    // no key opens on this launch, the workspace's neither: nothing can seal a line
    const made = await org.api("POST", `/api/bots/${bot.id}/tasks`, auth, { title: "While the service is down" });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    const thread = made.body.task.threadId as string;
    const seen = await watching(data, async () => {
      expect((await org.api("POST", `/api/bots/${bot.id}/messages`, auth, { threadId: thread, sendId: randomUUID(), text: "List the folder" })).status).toBe(202);
      await sleep(5_000);
      await expect.poll(() => busy(org, auth), { timeout: 90_000 }).toBe(false);
      // the service is back, the server is not restarted: a key refused at a start is asked for again at the next one only
      await vault.start();
      await sleep(3_000);
    });
    // the turn fails before it writes a line: the logs took nothing in the clear
    expect([seen.plain, plainLines(data)], state(thread)).toEqual([0, []]);

    await org.restart("SIGTERM");
    const back = await watching(data, async () => {
      expect(await turn(org, bot.id, thread, auth)).toBe(202);
      await expect.poll(async () => [...new Set(blocksOf(data, `events/${thread}.ndjson`).map((last) => last!.keyId))], { timeout: 120_000, interval: 500, message: state(thread) }).toEqual([ownerKeyId(keysBefore, person)]);
    });
    expect([back.plain, plainLines(data)]).toEqual([0, []]);
    const after = opened(data, await contentKeys(data, vault));
    for (const [file, lines] of linesBefore) expect(after.get(file)!.slice(0, lines.length), file).toEqual(lines);
  }, 900_000);

  it("keeps every line, none in the clear, when the server is killed while it re-seals a log", async () => {
    await org.kill("SIGTERM");
    const keys = await contentKeys(data, vault);
    const workspace = keys.get(ownerKeyId(keys, WORKSPACE)!)!;
    const own = keys.get(ownerKeyId(keys, person)!)!;
    // a long log of the person's conversation waiting under the workspace's key, a line a block
    const file = `events/${bot.threadId}.ndjson`;
    const lines = Array.from({ length: 30_000 }, (_unused, index) => JSON.stringify({ eventId: `waiting-${index}`, type: "content.delta", createdAt: "2026-12-25T12:00:00.000Z", threadId: bot.threadId, delta: `harbor ${index} ${"x".repeat(200)}` }));
    writeFileSync(join(data, file), `${lines.flatMap((line) => sealBlock(workspace, file, [line], [{ type: "content.delta", createdAt: "2026-12-25T12:00:00.000Z" }])).join("\n")}\n`);
    const hiddenCopies = () => readdirSync(join(data, "events")).filter((name) => name.endsWith(".sgx-tmp"));

    let killedMidway = 0;
    for (let round = 0; round < 2; round++) {
      const left = new Set(hiddenCopies());
      const underWay = () => hiddenCopies().some((name) => !left.has(name));
      const seen = await watching(data, async () => {
        const starting = org.start().catch(() => undefined);
        // a new hidden copy of the rewrite is there: the re-seal is under way
        for (const deadline = Date.now() + START_MS; !underWay() && Date.now() < deadline;) await sleep(2);
        const midway = underWay();
        await org.kill("SIGKILL");
        await starting;
        return midway;
      });
      if (seen.result) killedMidway++;
      expect(seen.plain, `round ${round}`).toBe(0);
      // the log is whole after the kill: every line, in order, under one key or the other
      expect(opened(data, keys).get(file), `round ${round}`).toEqual(lines);
    }
    expect(killedMidway).toBeGreaterThan(0);

    const seen = await watching(data, async () => {
      await org.start();
      await expect.poll(() => new Set(blocksOf(data, file).map((last) => last!.keyId)), { timeout: 180_000, interval: 500 }).toEqual(new Set([own.keyId]));
    });
    expect([seen.plain, plainLines(data)]).toEqual([0, []]);
    expect(opened(data, keys).get(file)).toEqual(lines);
  }, 900_000);
});
