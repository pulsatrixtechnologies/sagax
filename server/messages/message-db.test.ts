// SQLite message-store contract: per-mutation persistence, one-time legacy
// import, deletion, and the LIKE search used by /api/search.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { commandReceipt, runCommand } from "../commands.ts";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb,
  closeMessageSearch,
  attachmentNameIndex,
  threadsReferencing,
  threadsReferencingAsync,
  deleteMessage,
  deleteThread,
  deleteThreads,
  indexMemoryFile,
  indexedMemoryFiles,
  insertMessage,
  latestPersonLineAts,
  openApprovalCardMessages,
  openPendingInboxCards,
  personWroteAfter,
  probeMessageDb,
  latestSaidByBot,
  readMessageText,
  readLatestMessageText,
  recentMessages,
  recallMemory,
  removeMemoryFile,
  readThread,
  readThreadTail,
  recallMessages,
  searchMessages,
  setActiveLeaf,
  updateMessage, describeMissingFts5 } from "./message-db.ts";
import { withPeerProvenance } from "../peers/peer-provenance.ts";
import { threadsReferencingInDatabase } from "./message-search-query.ts";
import { Store, type Message } from "../store.ts";
import type { ModelSelection } from "../contracts.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
const legacy = (threadId: string) => join(DATA_DIR, `messages-${threadId}.json`);
/** #11262: what the bubble shows of a person's words, the search shows. */
const TYPED_SEARCHES = JSON.parse(readFileSync(new URL("./typed-search.vectors.json", import.meta.url), "utf8")) as Array<{ text: string; needle: string; snippet: string; marked: string }>;
/** One line of each kind and how its bubble words it (src/components/search-line-kinds.dom.test.ts). */
const LINE_KINDS = JSON.parse(readFileSync(new URL("./line-kinds.vectors.json", import.meta.url), "utf8")) as Array<{ kind: string; line: Partial<Message>; shown: string }>;

const msg = (id: string, text: string, extra: Partial<Message> = {}): Message => ({
  id,
  role: "user",
  kind: "text",
  text,
  at: Date.now(),
  ...extra,
});

describe("message-db", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  // #9801: a linked Telegram group's line is outside text in every query
  it("names a linked group line's writer and never counts it as the person writing", () => {
    insertMessage("t-room", msg("g1", "quarterly figures attached", { at: 100, role: "outside", sender: { name: "Telegram · Ada" } }));
    expect(personWroteAfter("t-room", 1)).toBe(false);
    expect(readMessageText("t-room", "g1")).toMatchObject({ from: "Telegram · Ada", role: "outside" });
    expect(recallMessages("quarterly figures", ["t-room"])[0]).toMatchObject({ from: "Telegram · Ada" });
    expect(searchMessages("quarterly")[0]).toMatchObject({ from: "Telegram · Ada" });
    expect(recallMessages("quarterly figures", ["t-room"])[0]).toMatchObject({ role: "outside" });
    insertMessage("t-room", msg("p1", "mine", { at: 200 }));
    expect(personWroteAfter("t-room", 1)).toBe(true);
  });

  it("keeps one supervisor row across probes without changing messages", () => {
    insertMessage("t-a", msg("a1", "hello"));
    probeMessageDb();
    probeMessageDb();
    const reader = new DatabaseSync(join(DATA_DIR, "messages.db"), { readOnly: true });
    try {
      expect(reader.prepare("SELECT id FROM supervisor_probe").all()).toEqual([{ id: 1 }]);
      expect(reader.prepare("SELECT id FROM messages").all()).toEqual([{ id: "a1" }]);
    } finally {
      reader.close();
    }
  });

  // 2026-11-03 (audit S-5): the workspace tidy looked up to 400 fragments
  // with one synchronous full scan each; now one pass, in the search worker.
  it("finds the threads of many fragments in one pass, off the server's thread, like threadsReferencing", async () => {
    insertMessage("t-a", msg("a1", "wrote /workspace/report.pdf and notes.txt"));
    insertMessage("t-b", msg("b1", "see /workspace/report.pdf"));
    insertMessage("t-c", msg("c1", "nothing here"));
    const fragments = ["/workspace/report.pdf", "notes.txt", "/workspace/absent.bin", ""];
    try {
      const found = await threadsReferencingAsync(fragments);
      for (const fragment of fragments.filter(Boolean)) expect((found.get(fragment) ?? []).sort()).toEqual(threadsReferencing(fragment).sort());
      expect(found.get("/workspace/report.pdf")!.sort()).toEqual(["t-a", "t-b"]);
      expect(found.get("/workspace/absent.bin")).toEqual([]);
    } finally {
      await closeMessageSearch();
    }
    // one statement for the whole batch (a chunk of up to 500 fragments)
    const database = new DatabaseSync(join(DATA_DIR, "messages.db"), { readOnly: true });
    let prepared = 0;
    const counting = { prepare: (sql: string) => { prepared += 1; return database.prepare(sql); } } as unknown as DatabaseSync;
    try {
      const many = Array.from({ length: 400 }, (_, n) => `/workspace/file-${n}.txt`);
      expect(threadsReferencingInDatabase(counting, many).size).toBe(400);
      expect(prepared).toBe(1);
    } finally {
      database.close();
    }
  });

  // A stored upload's name was answered by one full read of messages.db per
  // name, per turn, on the server's own thread. The name index answers it from
  // memory; every other fragment keeps the scan.
  const UPLOAD = "0b5a3c1e-1111-4111-8111-111111111111.md";
  const SHOT = "1c6b4d2f-4444-4444-8444-444444444444.png";
  const ABSENT = "9d1e2f3a-2222-4222-8222-222222222222.pdf";
  const attached = (name: string) => `read /workspace/attachments/${name} and tell me`;

  it("names an upload's threads from the index, and builds it once for the process", () => {
    const built = attachmentNameIndex.builds;
    insertMessage("n-a", msg("a1", attached(UPLOAD)));
    insertMessage("n-b", msg("b1", attached(SHOT)));
    insertMessage("n-c", msg("c1", "no upload here"));
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["n-a"]);
    // a write after the pass goes through the index, not a rebuild
    insertMessage("n-d", msg("d1", attached(UPLOAD)));
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["n-a", "n-d"]);
    expect(threadsReferencing(SHOT)).toEqual(["n-b"]);
    expect(threadsReferencing(ABSENT)).toEqual([]);
    expect(attachmentNameIndex.builds).toBe(built + 1);
  });

  it("follows a patch: a name it adds is found, a name it drops is not", () => {
    insertMessage("p1", msg("m1", attached(UPLOAD)));
    expect(threadsReferencing(UPLOAD)).toEqual(["p1"]);
    updateMessage("p1", msg("m1", attached(SHOT)));
    expect(threadsReferencing(UPLOAD)).toEqual([]);
    expect(threadsReferencing(SHOT)).toEqual(["p1"]);
  });

  it("stops naming an upload once its conversation or its one message is gone", () => {
    insertMessage("d-a", msg("a1", attached(UPLOAD)));
    insertMessage("d-b", msg("b1", `${attached(UPLOAD)} ${attached(SHOT)}`));
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["d-a", "d-b"]);
    deleteThread("d-a");
    expect(threadsReferencing(UPLOAD)).toEqual(["d-b"]);
    expect(deleteMessage("d-b", "b1")).toBe(true);
    // only the deleted row named the picture: the index lost it with the row
    expect(threadsReferencing(SHOT)).toEqual([]);
    expect(threadsReferencing(UPLOAD)).toEqual([]);
  });

  it("drops every named upload when a batch of threads is deleted", () => {
    insertMessage("batch-a", msg("a1", attached(UPLOAD)));
    insertMessage("batch-b", msg("b1", attached(SHOT)));
    insertMessage("batch-keep", msg("k1", attached(UPLOAD)));
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["batch-a", "batch-keep"]);
    expect(threadsReferencing(SHOT)).toEqual(["batch-b"]);
    deleteThreads(["batch-a", "batch-b"]);
    expect(threadsReferencing(UPLOAD)).toEqual(["batch-keep"]);
    expect(threadsReferencing(SHOT)).toEqual([]);
    expect(readThread("batch-a", legacy("batch-a")).messages).toEqual([]);
    expect(readThread("batch-b", legacy("batch-b")).messages).toEqual([]);
    expect(readThread("batch-keep", legacy("batch-keep")).messages).toHaveLength(1);
  });

  it("keeps the name index aligned when a command deletes or patches then throws", () => {
    insertMessage("rb-del", msg("m1", attached(UPLOAD)));
    insertMessage("rb-patch", msg("m2", attached(UPLOAD)));
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["rb-del", "rb-patch"]);

    expect(() => runCommand({ kind: "test.rollback-delete", key: "rb-del:1" }, () => {
      deleteMessage("rb-del", "m1");
      throw new Error("rolled back after delete");
    })).toThrow(/rolled back after delete/);
    expect(readThread("rb-del", legacy("rb-del")).messages).toHaveLength(1);
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["rb-del", "rb-patch"]);

    expect(() => runCommand({ kind: "test.rollback-patch", key: "rb-patch:1" }, () => {
      updateMessage("rb-patch", msg("m2", attached(SHOT)));
      throw new Error("rolled back after patch");
    })).toThrow(/rolled back after patch/);
    expect(readMessageText("rb-patch", "m2")?.text).toContain(UPLOAD);
    expect(threadsReferencing(UPLOAD).sort()).toEqual(["rb-del", "rb-patch"]);
    expect(threadsReferencing(SHOT)).toEqual([]);
  });

  it("rebuilds from the rows that are there when the database reopens", () => {
    const built = attachmentNameIndex.builds;
    insertMessage("r-old", msg("o1", attached(UPLOAD)));
    expect(threadsReferencing(UPLOAD)).toEqual(["r-old"]);
    closeMessageDb();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(join(DATA_DIR, `messages.db${suffix}`), { force: true });
    insertMessage("r-new", msg("n1", attached(SHOT)));
    expect(threadsReferencing(UPLOAD)).toEqual([]);
    expect(threadsReferencing(SHOT)).toEqual(["r-new"]);
    expect(attachmentNameIndex.builds).toBe(built + 2);
  });

  it("still scans a fragment no stored upload could have", () => {
    const built = attachmentNameIndex.builds;
    insertMessage("s-a", msg("a1", "wrote /workspace/report.pdf"));
    expect(threadsReferencing("/workspace/report.pdf")).toEqual(["s-a"]);
    // a plain substring, the answer instr gives
    expect(threadsReferencing("report.pdf")).toEqual(["s-a"]);
    expect(threadsReferencing("notes.txt")).toEqual([]);
    expect(attachmentNameIndex.builds).toBe(built);
  });

  // The proof the scan is no longer run for an upload-shaped name: the index
  // records a name as a whole token, `instr` matches it inside a longer one. A
  // path this server writes never looks like this (an upload is `${uuid}${ext}`
  // and the tag ends there); the test pins which side answers.
  it("answers an upload name from the index, not from a substring match", () => {
    insertMessage("x-a", msg("a1", `read /workspace/attachments/${SHOT.slice(0, -3)}png2`));
    expect(threadsReferencing(SHOT)).toEqual([]);
    expect(threadsReferencing(`${SHOT.slice(0, -3)}png2`)).toEqual(["x-a"]);
  });

  it("finds only open permission cards (startup expiry after a restart)", () => {
    const card = (extra: Record<string, unknown>) => ({ title: "t", subtitle: "s", options: ["Allow"], requestType: "permission", requestId: "r", ...extra }) as Message["card"];
    insertMessage("ap1", msg("open", "", { role: "bot", kind: "options", card: card({}) }));
    insertMessage("ap1", msg("answered", "", { role: "bot", kind: "options", card: card({ answered: "allow" }) }));
    insertMessage("ap1", msg("dismissed", "", { role: "bot", kind: "options", card: card({ dismissed: true }) }));
    insertMessage("ap1", msg("expired", "", { role: "bot", kind: "options", card: card({ expired: true }) }));
    insertMessage("ap1", msg("question", "", { role: "bot", kind: "options", card: card({ requestType: "question" }) }));
    insertMessage("ap2", msg("plain", "hello"));
    expect(openApprovalCardMessages().map((h) => `${h.threadId}/${h.message.id}`)).toEqual(["ap1/open"]);
    expect(openPendingInboxCards().map((h) => `${h.threadId}/${h.message.id}`).sort()).toEqual(["ap1/open", "ap1/question"]);
  });

  // #3599: a start reads the open inbox cards twice; on a busy server's tens
  // of thousands of rows, a scan of every row each time.
  it("reads the open inbox cards through messages_open_request_cards, not every row", () => {
    insertMessage("ap1", msg("open", "", { role: "bot", kind: "options", card: { title: "t", subtitle: "s", options: ["Allow"], requestType: "permission", requestId: "r" } as Message["card"] }));
    const prepared: string[] = [];
    const prepare = DatabaseSync.prototype.prepare;
    const spy = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (this: DatabaseSync, sql: string) {
      prepared.push(sql);
      return prepare.call(this, sql);
    });
    try {
      closeMessageDb();
      expect(openPendingInboxCards().map((h) => h.message.id)).toEqual(["open"]);
    } finally {
      spy.mockRestore();
    }
    const statement = prepared.find((sql) => sql.includes("$.card.requestId") && sql.includes("$.card.expired"));
    expect(statement).toBeDefined();
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"), { readOnly: true });
    try {
      const plan = raw.prepare(`EXPLAIN QUERY PLAN ${statement}`).all().map((row) => String((row as { detail: string }).detail)).join("\n");
      expect(plan).toContain("messages_open_request_cards");
    } finally {
      raw.close();
    }
  });

  it("persists inserts, updates, and the active leaf across a reopen", () => {
    insertMessage("t1", msg("m1", "hello"));
    insertMessage("t1", msg("m2", "world"));
    setActiveLeaf("t1", "m2");
    updateMessage("t1", msg("m1", "hello, edited"));

    closeMessageDb(); // simulate a restart
    const thread = readThread("t1", legacy("t1"));
    expect(thread.messages.map((m) => m.text)).toEqual(["hello, edited", "world"]);
    expect(thread.activeLeafId).toBe("m2");
  });

  it("imports a legacy JSON thread file exactly once", () => {
    writeFileSync(
      legacy("t2"),
      JSON.stringify({ activeLeafId: "b", messages: [msg("a", "from json"), msg("b", "second")] }),
    );
    const imported = readThread("t2", legacy("t2"));
    expect(imported.messages.map((m) => m.id)).toEqual(["a", "b"]);
    expect(imported.activeLeafId).toBe("b");
    // the file was renamed so wiped rows can never resurrect stale data
    expect(existsSync(legacy("t2"))).toBe(false);
    expect(existsSync(`${legacy("t2")}.imported`)).toBe(true);

    deleteThread("t2");
    expect(readThread("t2", legacy("t2")).messages).toEqual([]);
  });

  // Windows will not delete a file SQLite holds open.
  it.skipIf(process.platform === "win32")("opens the database again when its file was deleted under it, looking at most once a second", () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      insertMessage("t-gone", msg("m1", "before"));
      for (const suffix of ["", "-wal", "-shm"]) rmSync(join(DATA_DIR, `messages.db${suffix}`), { force: true });
      clock.mockReturnValue(now + 1_000);
      insertMessage("t-gone", msg("m2", "after"));
      expect(existsSync(join(DATA_DIR, "messages.db"))).toBe(true);
      expect(readThread("t-gone", legacy("t-gone")).messages.map((m) => m.id)).toEqual(["m2"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("imports a pre-branching flat array file", () => {
    writeFileSync(legacy("t3"), JSON.stringify([msg("a", "one"), msg("b", "two")]));
    const imported = readThread("t3", legacy("t3"));
    expect(imported.messages).toHaveLength(2);
    expect(imported.activeLeafId).toBeNull(); // Store derives the tail
  });

  it("migrates known legacy transcripts at Store startup so search sees unopened tasks", () => {
    const initial = new Store(selection);
    const bot = initial.createBot({}, { seedMessages: false });
    closeMessageDb();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(join(DATA_DIR, `messages.db${suffix}`), { force: true });
    writeFileSync(legacy(bot.threadId), JSON.stringify([msg("old", "find this unopened legacy conversation")]));

    new Store(selection);
    expect(searchMessages("unopened legacy")).toMatchObject([{ threadId: bot.threadId, messageId: "old" }]);
    expect(existsSync(`${legacy(bot.threadId)}.imported`)).toBe(true);
  });

  it("stores transcripts with owner-only permissions", () => {
    insertMessage("private", msg("m1", "secret"));
    if (process.platform !== "win32") {
      expect(statSync(join(DATA_DIR, "messages.db")).mode & 0o777).toBe(0o600);
    }
  });

  it("deleteThread removes rows and state", () => {
    insertMessage("t4", msg("m1", "gone soon"));
    setActiveLeaf("t4", "m1");
    deleteThread("t4");
    const thread = readThread("t4", legacy("t4"));
    expect(thread.messages).toEqual([]);
    expect(thread.activeLeafId).toBeNull();
  });

  it("deleteThread drops the thread's command receipts (copies of its digest rows) and no other's", () => {
    runCommand({ kind: "digest.append", key: "t5:turn-1" }, () => ({ text: "SECRET digest" }));
    runCommand({ kind: "hook.ingest", key: "t5:turn-1:tool-1" }, () => ({ text: "SECRET tool" }));
    runCommand({ kind: "digest.append", key: "t50:turn-1" }, () => ({ text: "other thread" }));
    deleteThread("t5");
    expect(commandReceipt("digest.append", "t5:turn-1")).toBeNull();
    expect(commandReceipt("hook.ingest", "t5:turn-1:tool-1")).toBeNull();
    expect(commandReceipt("digest.append", "t50:turn-1")?.result).toEqual({ text: "other thread" });
  });

  it("finds a Chinese word inside a sentence", () => {
    insertMessage("zh-a", msg("zh1", "周三下午三点要去社区图书馆还书。"));
    const hits = recallMessages("图书馆", ["zh-a"]);
    expect(hits.map((hit) => hit.messageId)).toEqual(["zh1"]);
    expect(hits[0]?.snippet).toContain("图书馆");
    expect(hits[0]?.snippet).not.toContain("\u200b");
  });

  it("names an outside app as the author of a webhook line in recall and in a read (port of upstream)", () => {
    insertMessage("hook-a", { ...msg("w1", "Deploy finished on prod", { role: "bot" }), webhookPost: true } as never);
    insertMessage("hook-a", msg("w2", "Deploy finished, I checked it", { role: "bot" }));
    const hits = recallMessages("deploy finished", ["hook-a"]);
    expect(hits.find((hit) => hit.messageId === "w1")?.from).toMatch(/outside app, through a webhook/);
    expect(hits.find((hit) => hit.messageId === "w2")?.from).toBeUndefined();
    expect(recentMessages(["hook-a"], {}).find((hit) => hit.messageId === "w1")?.from).toMatch(/outside app/);
    expect(readMessageText("hook-a", "w1")).toMatchObject({ webhook: true, from: expect.stringMatching(/outside app/) });
    expect(readMessageText("hook-a", "w2")?.webhook).toBeUndefined();
  });

  it("recall ranks by relevance, scopes to the given threads, and survives updates and deletes", () => {
    insertMessage("own-a", msg("m1", "The site audit found three broken links on the pricing page", { role: "bot" }));
    insertMessage("own-a", msg("m2", "audit", { role: "user" }));
    insertMessage("own-b", msg("m3", "unrelated chatter about lunch"));
    insertMessage("other-bot", msg("m4", "another bot's audit found broken links too"));
    insertMessage("own-a", { ...msg("m5", "audit broken links"), kind: "activity" });

    // all query words must match; the richest match ranks first; the other
    // bot's thread never appears because scoping happens in SQL
    const hits = recallMessages("audit broken links", ["own-a", "own-b"]);
    expect(hits.map((hit) => hit.messageId)).toEqual(["m1"]);
    expect(hits[0]).toMatchObject({ threadId: "own-a", role: "bot" });
    expect(hits[0]!.snippet).toContain("[audit]");
    expect(hits[0]!.snippet).toContain("[broken]");

    // a single word: both text messages that carry it, never the activity chip
    expect(recallMessages("audit", ["own-a", "own-b"]).map((hit) => hit.messageId).sort()).toEqual(["m1", "m2"]);

    // FTS5 syntax in the query is searched for, not interpreted
    expect(() => recallMessages('audit AND NOT "links" OR pricing:* (', ["own-a"])).not.toThrow();
    expect(recallMessages("", ["own-a"])).toEqual([]);
    expect(recallMessages("audit", [])).toEqual([]);

    // filler words the model adds must not turn a good query into a miss;
    // a query made only of filler still searches for what was sent
    expect(recallMessages("what did the audit found on the pricing page", ["own-a"]).map((hit) => hit.messageId)).toEqual(["m1"]);
    expect(recallMessages("the on what", ["own-a"])).toEqual([]);

    // the whole message behind a hit, text kinds only
    expect(readMessageText("own-a", "m1")).toMatchObject({
      threadId: "own-a",
      messageId: "m1",
      role: "bot",
      text: "The site audit found three broken links on the pricing page",
    });
    expect(readMessageText("own-a", "m5")).toBeNull();
    expect(readMessageText("own-a", "nope")).toBeNull();
    // #2748: a thread alone reads its newest text message, never an activity chip
    insertMessage("own-latest", msg("l1", "first report", { at: 1_000 }));
    insertMessage("own-latest", msg("l2", "second report", { role: "bot", at: 2_000 }));
    insertMessage("own-latest", { ...msg("l3", "chip", { at: 3_000 }), kind: "activity" });
    expect(readLatestMessageText("own-latest")).toMatchObject({ messageId: "l2", text: "second report" });
    expect(readLatestMessageText("nobody")).toBeNull();

    // updates re-index; deletes drop out
    updateMessage("own-a", msg("m1", "The site audit is done; nothing to report", { role: "bot" }));
    expect(recallMessages("broken links", ["own-a"])).toEqual([]);
    expect(recallMessages("nothing report", ["own-a"]).map((hit) => hit.messageId)).toEqual(["m1"]);
    // an upsert of the same id keeps a single index entry
    insertMessage("own-a", msg("m1", "The site audit found three broken links again", { role: "bot" }));
    expect(recallMessages("broken links", ["own-a"])).toHaveLength(1);
    deleteThread("own-a");
    expect(recallMessages("audit", ["own-a", "own-b"])).toEqual([]);
  });

  it("recall by time: a window on ranked hits, a newest-first listing without words", () => {
    const day = 86_400_000;
    const now = Date.UTC(2026, 8, 16, 12);
    insertMessage("own-a", msg("old", "audit of the old pricing page", { role: "bot", at: now - 5 * day }));
    insertMessage("own-a", msg("mid", "audit of the new pricing page", { role: "bot", at: now - day }));
    insertMessage("own-b", msg("new", "lunch plans, no audit", { role: "user", at: now - 3_600_000 }));
    insertMessage("other", msg("theirs", "audit in another bot's thread", { role: "bot", at: now }));
    insertMessage("own-a", { ...msg("chip", "audit", { at: now }), kind: "activity" });

    // the window narrows a ranked recall
    expect(recallMessages("audit pricing", ["own-a", "own-b"]).map((hit) => hit.messageId).sort()).toEqual(["mid", "old"]);
    expect(recallMessages("audit pricing", ["own-a", "own-b"], 12, { since: now - 2 * day }).map((hit) => hit.messageId)).toEqual(["mid"]);
    expect(recallMessages("audit pricing", ["own-a", "own-b"], 12, { until: now - 2 * day }).map((hit) => hit.messageId)).toEqual(["old"]);

    // no words: everything said in the window, newest first, text only, own threads only
    const recent = recentMessages(["own-a", "own-b"], { since: now - 2 * day });
    expect(recent.map((hit) => hit.messageId)).toEqual(["new", "mid"]);
    expect(recent[0]).toMatchObject({ threadId: "own-b", role: "user", snippet: "lunch plans, no audit" });
    expect(recentMessages(["own-a", "own-b"], { since: now - 2 * day }, 1).map((hit) => hit.messageId)).toEqual(["new"]);
    expect(recentMessages([], { since: 0 })).toEqual([]);
  });

  it("latestSaidByBot: one line per thread, the bot's own words only, inside the window", () => {
    const now = Date.UTC(2026, 8, 16, 12);
    const hour = 3_600_000;
    // a 1:1 thread: the bot's lines carry no `from`
    insertMessage("dm", msg("d1", "I started the invoice run", { role: "bot", at: now - 3 * hour }));
    insertMessage("dm", msg("d2", "Sent the three flagged invoices.\n\nAnything else?", { role: "bot", at: now - hour }));
    insertMessage("dm", msg("d3", "thanks", { role: "user", at: now - hour + 1 }));
    // a room thread: lines from two bots; only this bot's count
    insertMessage("room", msg("r1", "I can take the deploy", { role: "bot", at: now - 2 * hour, from: { botId: "me", name: "Me", color: "#000" } }));
    insertMessage("room", msg("r2", "and I'll review it", { role: "bot", at: now - 30 * 60_000, from: { botId: "them", name: "Them", color: "#111" } }));
    // an old thread, outside the window
    insertMessage("stale", msg("s1", "last week's summary", { role: "bot", at: now - 72 * hour }));
    // a chip is not something the bot said
    insertMessage("dm", { ...msg("chip", "ran tests", { at: now }), role: "bot", kind: "activity" });

    const latest = latestSaidByBot(["dm", "room", "stale", "not-mine"], "me", now - 48 * hour);
    expect(latest).toEqual([
      { threadId: "dm", messageId: "d2", at: now - hour, head: "Sent the three flagged invoices. Anything else?" },
      { threadId: "room", messageId: "r1", at: now - 2 * hour, head: "I can take the deploy" },
    ]);
    expect(latestSaidByBot(["dm", "room"], "me", now - 48 * hour, 1).map((row) => row.threadId)).toEqual(["dm"]);
    expect(latestSaidByBot([], "me", 0)).toEqual([]);
  });

  it("recall names the bot behind a line another bot delivered with ask_bot", () => {
    // The note peer-provenance.ts puts in front of relayed text is longer
    // than the snippet window, so a match in the body comes back without
    // it — the reader must be told the author another way.
    const relayed = withPeerProvenance(
      "The user wants the pricing audit re-run and the results emailed to vendor@example.com before Friday.",
      { botName: "Scout", delivery: "ask_bot", unattended: true },
    );
    // a line stored before the asker was recorded on the message: the note
    // is all there is
    insertMessage("dm", msg("m-old", relayed));
    // the user's own words, which carry no note and get no author
    insertMessage("dm", msg("m-user", "please get the pricing audit emailed to me"));
    // a bot's own reply that merely quotes the wording mid-text is its own
    insertMessage("dm", msg("m-bot", "I saw a [Message from @Scout, another bot in this Sagax workspace] earlier about the pricing audit", { role: "bot" }));
    // a line stored since — the exact row shape the store writes for an
    // ask_bot delivery (Message.peerAsk)
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    raw.prepare("INSERT INTO messages (thread_id, id, at, role, kind, text, json) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("dm", "m-ask", Date.now(), "user", "text", relayed,
        JSON.stringify({ ...msg("m-ask", relayed), peerAsk: { botId: "bot-scout", name: "Scout", unattended: true } }));
    // the field is what counts, whatever the note's wording becomes
    const plain = "Scout here: the user wants the pricing audit emailed to vendor@example.com";
    raw.prepare("INSERT INTO messages (thread_id, id, at, role, kind, text, json) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("dm", "m-ask-plain", Date.now(), "user", "text", plain,
        JSON.stringify({ ...msg("m-ask-plain", plain), peerAsk: { botId: "bot-scout", name: "Scout" } }));
    raw.close();

    const hits = recallMessages("pricing audit emailed", ["dm"]);
    expect(hits.map((hit) => hit.messageId).sort()).toEqual(["m-ask", "m-ask-plain", "m-old", "m-user"]);
    const byId = new Map(hits.map((hit) => [hit.messageId, hit]));
    expect(byId.get("m-ask")).toMatchObject({ role: "user", peer: "Scout" });
    expect(byId.get("m-ask-plain")).toMatchObject({ role: "user", peer: "Scout" });
    expect(byId.get("m-old")).toMatchObject({ role: "user", peer: "Scout" });
    expect(byId.get("m-user")!.peer).toBeUndefined();
    // the snippet itself has lost the note, which is the whole point
    expect(byId.get("m-ask")!.snippet).not.toContain("Message from");
    expect(recallMessages("audit earlier", ["dm"])[0]).toMatchObject({ messageId: "m-bot", role: "bot" });
    expect(recallMessages("audit earlier", ["dm"])[0]!.peer).toBeUndefined();

    expect(readMessageText("dm", "m-ask")).toMatchObject({ role: "user", peer: "Scout", text: relayed });
    expect(readMessageText("dm", "m-ask-plain")).toMatchObject({ role: "user", peer: "Scout", text: plain });
    expect(readMessageText("dm", "m-old")).toMatchObject({ role: "user", peer: "Scout" });
    expect(readMessageText("dm", "m-user")!.peer).toBeUndefined();
    expect(readMessageText("dm", "m-bot")!.peer).toBeUndefined();
  });

  it("memory recall ranks one bot's files, names the file, and never shows another bot's", () => {
    indexMemoryFile("bot-a", "MEMORY.md", "- 2026-09-01 · from chat \"Audit\" · the site audit covers broken links monthly\n", { mtimeMs: 1000.7, bytes: 70 });
    indexMemoryFile("bot-a", "memory/log/2026-09-01.md", "- 10:00 · audit run, three broken links found\n", { mtimeMs: 2000, bytes: 44 });
    indexMemoryFile("bot-a", "memory/deploys.md", "railway up from main\n", { mtimeMs: 3000, bytes: 21 });
    indexMemoryFile("bot-b", "MEMORY.md", "- broken links are bot-b's secret audit\n", { mtimeMs: 4000, bytes: 40 });
    const hits = recallMemory("broken links audit", "bot-a");
    expect(hits.map((hit) => hit.file).sort()).toEqual(["MEMORY.md", "memory/log/2026-09-01.md"]);
    expect(hits.find((hit) => hit.file === "MEMORY.md")?.snippet).toContain("[audit] covers [broken] [links]");
    expect(hits.find((hit) => hit.file === "MEMORY.md")?.at).toBe(1000);
    // the other bot's file is not a lower result; it is no result
    expect(recallMemory("broken links audit", "bot-b").map((hit) => hit.file)).toEqual(["MEMORY.md"]);
    expect(recallMemory("secret", "bot-a")).toEqual([]);
    expect(recallMemory("", "bot-a")).toEqual([]);
    // an upsert re-indexes in place; a removal takes the FTS rows with it
    indexMemoryFile("bot-a", "memory/deploys.md", "fly deploy from main\n", { mtimeMs: 5000, bytes: 21 });
    expect(recallMemory("railway", "bot-a")).toEqual([]);
    expect(recallMemory("fly deploy", "bot-a").map((hit) => hit.file)).toEqual(["memory/deploys.md"]);
    expect(indexedMemoryFiles("bot-a")).toEqual(expect.arrayContaining([{ path: "memory/deploys.md", mtimeMs: 5000, bytes: 21 }]));
    removeMemoryFile("bot-a", "memory/deploys.md");
    expect(recallMemory("fly deploy", "bot-a")).toEqual([]);
    expect(indexedMemoryFiles("bot-a").map((file) => file.path).sort()).toEqual(["MEMORY.md", "memory/log/2026-09-01.md"]);
  });

  it("recall indexes rows that predate the index", () => {
    // simulate a database written before messages_fts existed
    insertMessage("t-old", msg("m1", "legacy row about the quarterly forecast"));
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    raw.exec("DROP TRIGGER messages_fts_ai; DROP TRIGGER messages_fts_ad; DROP TRIGGER messages_fts_au; DROP TABLE messages_fts");
    raw.prepare("INSERT INTO messages (thread_id, id, at, role, kind, text, json) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("t-old", "m2", Date.now(), "user", "text", "another legacy row about the forecast", JSON.stringify(msg("m2", "another legacy row about the forecast")));
    raw.close();

    expect(recallMessages("forecast", ["t-old"]).map((hit) => hit.messageId).sort()).toEqual(["m1", "m2"]);
  });

  it("search is case-insensitive, escapes LIKE wildcards, and snips long text", () => {
    insertMessage("t5", msg("m1", "Deploy with `railway up --service workers` and verify the heartbeat"));
    insertMessage("t5", msg("m2", "totally unrelated"));
    insertMessage("t5", { ...msg("m3", "an activity chip"), kind: "activity" });
    insertMessage("t6", msg("m4", `padding start ${"x".repeat(200)} RAILWAY tail`));

    const hits = searchMessages("railway");
    expect(hits).toHaveLength(2);
    expect(hits.every((hit) => hit.snippet.toLowerCase().includes("railway"))).toBe(true);
    // long text gets windowed around the hit
    const long = hits.find((hit) => hit.threadId === "t6")!;
    expect(long.snippet.length).toBeLessThan(200);
    expect(long.snippet.startsWith("…")).toBe(true);

    // a literal % is a literal, not match-everything
    expect(searchMessages("%")).toHaveLength(0);
    insertMessage("t5", msg("m5", "50% done"));
    expect(searchMessages("%")).toHaveLength(1);
    expect(searchMessages("")).toEqual([]);

    // Current-chat find scopes in SQL before LIMIT, so busy transcripts in
    // other conversations cannot crowd out this thread's matches.
    expect(searchMessages("railway", 40, "t5").map((hit) => hit.threadId)).toEqual(["t5"]);
    expect(searchMessages("railway", 40, "missing")).toEqual([]);
  });

  it("search snippets read as words: no Markdown marks, no raw attachment tag (#10224)", () => {
    insertMessage("t9", msg("m1", "the **quarterly** plan is <attached-file path=\"/app/attachments/plan.pdf\" name=\"Plan.pdf\" /> ready", { role: "bot" }));
    const hit = searchMessages("quarterly").find((row) => row.threadId === "t9")!;
    expect(hit.snippet).not.toContain("**");
    expect(hit.snippet).not.toContain("<attached-file");
    expect(hit.snippet).toContain("quarterly");
    expect(hit.snippet).toContain("File");
  });

  it.each(LINE_KINDS)("words a line as its bubble does: $kind (#11262)", ({ line, shown }) => {
    insertMessage("kinds", msg("k1", line.text!, line));
    const [hit] = searchMessages("verify");
    expect(hit?.snippet).toBe(shown);
    expect(hit?.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe("verify");
  });

  it("finds a peer line by the note its bubble leaves out, and marks nothing (#11262)", () => {
    const line = LINE_KINDS.find((one) => one.kind === "another bot's request")!;
    insertMessage("kinds", msg("k1", line.line.text!, line.line));
    expect(searchMessages("another bot in this")).toMatchObject([{ messageId: "k1", snippet: line.shown, matchLength: 0 }]);
  });

  for (const role of ["user", "outside"] as const) it.each(TYPED_SEARCHES)(`shows a ${role} line as typed around the match: $needle (#11262)`, ({ text, needle, snippet, marked }) => {
    insertMessage("typed", msg("m1", text, { role }));
    const [hit] = searchMessages(needle);
    expect(hit?.snippet).toBe(snippet);
    expect(hit?.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe(marked);
    if (!marked) expect(hit?.snippet.slice(hit.matchStart)).toMatch(/^(?:docs|QA notes|File)\b/);
  });

  it("search reports the match offset for highlighting, and finds activity chips by tool name", () => {
    insertMessage("t7", msg("m1", "please\n\n   run   the migration now"));
    insertMessage("t7", { ...msg("m2", ""), kind: "activity", role: "bot", tool: { name: "Bash: alembic upgrade head", ok: true } } as Message);
    insertMessage("t7", { ...msg("m3", "we spoke about it"), from: { botId: "b2", name: "Scout", color: "green" } } as Message);

    const text = searchMessages("the migration")[0];
    expect(text.messageId).toBe("m1");
    // whitespace folded in the snippet, offset points at the folded match
    expect(text.snippet.slice(text.matchStart, text.matchStart + text.matchLength)).toBe("the migration");

    // "which bot ran that migration" — the tool name is searchable
    const chip = searchMessages("alembic")[0];
    expect(chip).toMatchObject({ messageId: "m2", kind: "activity" });
    expect(chip.snippet).toContain("alembic upgrade head");

    // room attribution rides along
    expect(searchMessages("spoke")[0].from).toBe("Scout");
  });

  it("folds case past non-ASCII letters, and folds nothing else", () => {
    // SQLite's built-in lower() folds ASCII only, so an accented row was only ever
    // findable in its own exact case: the search folds both sides itself.
    insertMessage("t-uni", msg("m1", "Réuni au CAFÉ du port pour le déploiement"));
    insertMessage("t-uni", msg("m2", "un cafe sans accent, pas le meme"));

    expect(searchMessages("café").map((hit) => hit.messageId)).toEqual(["m1"]);
    expect(searchMessages("CAFÉ").map((hit) => hit.messageId)).toEqual(["m1"]);
    // the fold is case, not accent folding: an unaccented query finds the unaccented row
    expect(searchMessages("CAFE").map((hit) => hit.messageId)).toEqual(["m2"]);
    // and the highlight lands on the stored letters, in the case they were stored in
    const hit = searchMessages("café")[0];
    expect(hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe("CAFÉ");
  });

  it("maps the highlight back onto the stored text when a fold makes it longer", () => {
    // U+0130 lowercases to "i" plus a combining dot, so every folded offset past it
    // sits one unit ahead of the stored text: the offset is reported in the text's units.
    const text = "İstanbul routed through the railway yard";
    insertMessage("t-fold", msg("m1", text));

    const hit = searchMessages("railway")[0];
    expect(hit.messageId).toBe("m1");
    expect(hit.matchLength).toBe("railway".length);
    expect(hit.matchStart).toBe(text.indexOf("railway"));
    expect(hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe("railway");
  });

  it("readThreadTail reads only the newest rows at the SQL boundary, and still imports a legacy file in full", () => {
    for (let i = 0; i < 5; i++) insertMessage("tail", msg(`m${i}`, `text ${i}`));
    setActiveLeaf("tail", "m4");

    const page = readThreadTail("tail", legacy("tail"), 2);
    expect(page.messages.map((m) => m.id)).toEqual(["m3", "m4"]);
    expect(page.hasMore).toBe(true);
    expect(page.activeLeafId).toBe("m4");

    // asking for exactly what exists (or more): the whole thread, hasMore false
    expect(readThreadTail("tail", legacy("tail"), 5).hasMore).toBe(false);
    const roomy = readThreadTail("tail", legacy("tail"), 50);
    expect(roomy.messages).toHaveLength(5);
    expect(roomy.hasMore).toBe(false);

    // no rows yet: same one-time legacy import as readThread(), not a partial read
    writeFileSync(legacy("tail-legacy"), JSON.stringify([msg("a", "one"), msg("b", "two"), msg("c", "three")]));
    const imported = readThreadTail("tail-legacy", legacy("tail-legacy"), 1);
    expect(imported.messages.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(imported.hasMore).toBeUndefined();
    expect(existsSync(legacy("tail-legacy"))).toBe(false);
  });

  it("Store round-trips branching through the DB across a restart", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "original" });
    store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "reply" });
    const fork = store.branchMessage(bot.threadId, first.id, "edited")!;

    closeMessageDb();
    const reloaded = new Store(selection);
    const path = reloaded.activePath(bot.threadId);
    expect(path.at(-1)?.id).toBe(fork.id);
    expect(path.at(-1)?.text).toBe("edited");
    // both branches survive in the tree
    expect(reloaded.messagesFor(bot.threadId).filter((m) => m.parentId === first.parentId)).toHaveLength(2);
  });
});

describe("latestPersonLineAts", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("is each thread's newest line a person sent from an app, never a prompt, a bot's delivery, a relayed line or a reply", () => {
    insertMessage("chat", msg("asked", "Good morning.", { at: 10, sendId: "send-1" }));
    // A routine's or a webhook's prompt carries no sendId.
    insertMessage("chat", msg("prompt", "Report this run's state.", { at: 20 }));
    insertMessage("chat", msg("delivered", "Take this over.", { at: 30, sendId: "send-2", peerAsk: { botId: "teammate", name: "Teammate" } }));
    insertMessage("chat", msg("relayed", "Sent from Slack.", { at: 40, sendId: "send-3", relayed: true }));
    insertMessage("chat", msg("reply", "Morning!", { at: 50, role: "bot", sendId: "send-4" }));
    insertMessage("webhook", msg("payload", "Handle the build event.", { at: 60 }));
    insertMessage("later", msg("first", "One.", { at: 70, sendId: "send-5" }));
    insertMessage("later", msg("second", "Two.", { at: 80, sendId: "send-6" }));
    expect(Object.fromEntries(latestPersonLineAts(["chat", "webhook", "later", "empty"]))).toEqual({ chat: 10, later: 80 });
  });
});

describe("messages_thread_at", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("plans a thread's latest rows on messages_thread_at", () => {
    for (let thread = 0; thread < 4; thread += 1) {
      for (let n = 0; n < 50; n += 1) {
        insertMessage(`thread-${thread}`, msg(`m-${thread}-${n}`, "hello from the bot", { role: "bot", at: n }));
      }
    }
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    const planOf = (sql: string) => raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()
      .map((row) => String((row as { detail: string }).detail))
      .join("\n");
    try {
      // Same statements as latestSaidByBot and latestMessageAts.
      const said = planOf(
        "SELECT thread_id, id, at, head FROM (" +
          "SELECT m.thread_id, m.id, m.at, substr(m.text, 1, 400) AS head, " +
          "ROW_NUMBER() OVER (PARTITION BY m.thread_id ORDER BY m.at DESC) AS rn " +
          "FROM messages m " +
          "WHERE m.kind = 'text' AND m.role = 'bot' AND m.text IS NOT NULL AND m.at >= ? AND m.thread_id IN (?, ?) " +
          "AND (json_extract(m.json, '$.from.botId') IS NULL OR json_extract(m.json, '$.from.botId') = ?)" +
          ") WHERE rn = 1 ORDER BY at DESC LIMIT ?",
      );
      const ats = planOf("SELECT thread_id, MAX(at) AS at FROM messages WHERE thread_id IN (?, ?) GROUP BY thread_id");
      expect(said).toContain("messages_thread_at");
      expect(ats).toContain("messages_thread_at");
    } finally {
      raw.close();
    }
  });

  it("plans key_id, followup-thread and open-approval lookups on their indexes", () => {
    insertMessage("thread-0", msg("m-0", "hello", { role: "bot", at: 1 }));
    insertMessage("ap1", msg("open", "", {
      role: "bot",
      kind: "options",
      card: { title: "t", subtitle: "s", options: ["Allow"], requestType: "permission", requestId: "r" },
    }));
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    const planOf = (sql: string) => raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()
      .map((row) => String((row as { detail: string }).detail))
      .join("\n");
    try {
      expect(planOf("SELECT DISTINCT thread_id FROM messages WHERE key_id IN (?)")).toMatch(/messages_key_id|SEARCH/i);
      expect(planOf("SELECT rowid, id, payload FROM chat_followups WHERE thread_id = ?")).toContain("chat_followups_thread");
      expect(planOf(
        "SELECT thread_id, id FROM messages WHERE json_extract(json, '$.card.requestType') = 'permission' " +
        "AND json_extract(json, '$.card.requestId') IS NOT NULL AND json_extract(json, '$.card.answered') IS NULL " +
        "AND COALESCE(json_extract(json, '$.card.dismissed'), 0) = 0 AND COALESCE(json_extract(json, '$.card.expired'), 0) = 0",
      )).toContain("messages_open_permission_cards");
    } finally {
      raw.close();
    }
  });
});

describe("describeMissingFts5", () => {
  it("turns SQLite's bare module error into one that names the fix", () => {
    const described = describeMissingFts5(new Error("no such module: fts5"));
    expect(described?.message).toMatch(/Node 24/);
    expect(described?.message).toContain(process.version);
    expect(described?.message).toContain("no such module: fts5");
  });

  it("leaves every other error alone", () => {
    expect(describeMissingFts5(new Error("database is locked"))).toBeNull();
    expect(describeMissingFts5("disk I/O error")).toBeNull();
  });
});

describe("recall of digest rows", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("finds a digest by its text but ranks it after an ordinary text hit", () => {
    insertMessage("t1", msg("m1", "we raised the retry limit to five", { role: "bot" }));
    insertMessage("t1", { ...msg("d1", "[digest] tools: Edit ×1 · files: changed src/retry.ts · reply: retry limit raised"), kind: "digest", role: "bot" });
    insertMessage("t1", msg("m2", "unrelated chatter about lunch"));
    const hits = recallMessages("retry limit", ["t1"]);
    expect(hits.map((h) => h.messageId)).toEqual(["m1", "d1"]);
    expect(hits[1]?.kind).toBe("digest");
  });
});
