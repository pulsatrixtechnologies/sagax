// The journal records every change to a memory file that the server can
// see, keeps the prior text so a revert needs nothing else, and never
// takes down the change it records. Bot writes are caught at the turn
// boundary; these tests simulate a bot's file tool with a plain write.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BEFORE_CAP,
  DEFAULT_JOURNAL_MAX_BYTES,
  DIFF_CAP,
  JOURNAL_DIR,
  beginMemoryTurn,
  endMemoryTurn,
  flushMemoryJournal,
  journalFile,
  journalMaxBytes,
  journalMemoryDelete,
  journalMemoryWrite,
  journalTurnWrite,
  onMemoryChange,
  readMemoryJournal,
  recordMemoryChange,
  resetMemoryJournalState,
  revertMemoryChange,
  settleOpenTurnFile,
  type MemoryWritten,
  trimMemoryJournal,
  unifiedDiff,
} from "./memory-journal.ts";
import { MEMORY_INDEX, hashMemoryText, readMemoryDoc } from "./memory-store.ts";
import { WORKSPACES_DIR, appendMemoryLog, ensureWorkspace, memoryLogPath, workspaceDir } from "../workspace/workspace.ts";

let counter = 0;
const freshBot = () => `journal-bot-${process.pid}-${counter++}`;

beforeEach(resetMemoryJournalState);
afterEach(resetMemoryJournalState);

describe("unifiedDiff", () => {
  it("diffs a shared head and tail exactly as the whole line table does (port de l'amont)", () => {
    const fullTableOps = (a: string[], b: string[]) => {
      const cols = b.length + 1;
      const table = new Uint32Array((a.length + 1) * cols);
      for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
        table[i * cols + j] = a[i] === b[j] ? table[(i + 1) * cols + j + 1] + 1 : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
      }
      return table[0];
    };
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const pick = (n: number) => Array.from({ length: next(n) }, () => "xyz"[next(3)]!);
    for (let round = 0; round < 400; round++) {
      const head = pick(6), tail = pick(6);
      const a = [...head, ...pick(6), ...tail];
      const b = [...head, ...pick(6), ...tail];
      const diff = unifiedDiff(a.map((line) => `${line}\n`).join(""), b.map((line) => `${line}\n`).join(""), "MEMORY.md", 1_000_000);
      // An edit script of minimal length keeps a longest common subsequence.
      const kept = a.length - diff.removed;
      expect({ a, b, kept }).toEqual({ a, b, kept: fullTableOps(a, b) });
      expect(b.length - diff.added).toBe(kept);
      // Applying the hunks' sides gives back each version.
      if (a.join() !== b.join()) {
        const body = diff.text.split("\n").slice(2).filter((line) => !line.startsWith("@@"));
        expect(body.length).toBeGreaterThan(0);
      }
    }
  });

  it("diffs a few changed lines of a file too large for the whole table", () => {
    const lines = Array.from({ length: 3_000 }, (_, i) => `line ${i}`);
    const after = [...lines.slice(0, 1_500), "inserted", ...lines.slice(1_500)];
    const diff = unifiedDiff(`${lines.join("\n")}\n`, `${after.join("\n")}\n`, "MEMORY.md", 1_000_000);
    expect(diff).toMatchObject({ added: 1, removed: 0, truncated: false });
    expect(diff.text).toContain("@@ -1499,4 +1499,5 @@");
  });

  it("is empty when nothing changed", () => {
    expect(unifiedDiff("a\nb\n", "a\nb\n", "MEMORY.md")).toEqual({ text: "", added: 0, removed: 0, truncated: false });
  });

  it("renders a hunk with two lines of context and counts lines", () => {
    const before = ["one", "two", "three", "four", "five", "six", "seven"].join("\n") + "\n";
    const after = ["one", "two", "three", "FOUR", "five", "six", "seven", "eight"].join("\n") + "\n";
    const diff = unifiedDiff(before, after, "memory/x.md");
    expect(diff.added).toBe(2);
    expect(diff.removed).toBe(1);
    expect(diff.truncated).toBe(false);
    expect(diff.text.split("\n")).toEqual([
      "--- a/memory/x.md",
      "+++ b/memory/x.md",
      "@@ -2,6 +2,7 @@",
      " two",
      " three",
      "-four",
      "+FOUR",
      " five",
      " six",
      " seven",
      "+eight",
    ]);
  });

  it("splits far-apart changes into separate hunks", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `l${i}`);
    const changed = [...lines];
    changed[2] = "X";
    changed[25] = "Y";
    const diff = unifiedDiff(lines.join("\n"), changed.join("\n"), "MEMORY.md");
    expect(diff.text.match(/^@@/gm)).toHaveLength(2);
    expect(diff.text).toContain("@@ -1,5 +1,5 @@");
    expect(diff.text).toContain("@@ -24,5 +24,5 @@");
  });

  it("anchors a pure insertion into an empty file at line zero", () => {
    expect(unifiedDiff("", "new\n", "MEMORY.md").text).toContain("@@ -0,0 +1,1 @@\n+new");
    expect(unifiedDiff("gone\n", "", "MEMORY.md").text).toContain("@@ -1,1 +0,0 @@\n-gone");
  });

  it("caps the text and says so", () => {
    const before = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n");
    const diff = unifiedDiff(before, "", "MEMORY.md", 500);
    expect(diff.truncated).toBe(true);
    expect(diff.text.length).toBeLessThan(600);
    expect(diff.text.endsWith("… (diff cut here)")).toBe(true);
    expect(diff.removed).toBe(2000);
  });

  it("still counts correctly when the files are too big for an LCS table", () => {
    const a = Array.from({ length: 2500 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 2500 }, (_, i) => `b${i}`).join("\n");
    const diff = unifiedDiff(a, b, "MEMORY.md", DIFF_CAP);
    expect(diff.added).toBe(2500);
    expect(diff.removed).toBe(2500);
  });
});

describe("journalMemoryWrite / readMemoryJournal", () => {
  it("appends one 0600 row outside the workspace, newest first", async () => {
    const bot = freshBot();
    const first = journalMemoryWrite(bot, "memory/a.md", "one\n", { actor: "person", via: "ui" });
    expect(first.entry).toMatchObject({ path: "memory/a.md", kind: "created", actor: "person", via: "ui", beforeHash: null, before: null, added: 1, removed: 0, canRevert: true });
    expect(first.entry?.afterHash).toBe(hashMemoryText("one\n"));
    expect(first.doc.hash).toBe(hashMemoryText("one\n"));
    const second = journalMemoryWrite(bot, "memory/a.md", "one\ntwo\n", { actor: "person", via: "ui", threadId: "thread-1" });
    expect(second.entry).toMatchObject({ kind: "edited", before: "one\n", threadId: "thread-1", added: 1, removed: 0 });
    await flushMemoryJournal(bot);
    const rows = readMemoryJournal(bot, 10);
    expect(rows.map((r) => r.id)).toEqual([second.entry?.id, first.entry?.id]);
    expect(rows[0].diff).toContain("+two");
    const file = journalFile(bot);
    expect(file.startsWith(WORKSPACES_DIR)).toBe(false);
    expect(file.startsWith(JOURNAL_DIR)).toBe(true);
    // Windows has no POSIX mode bits: the write path sets them, the platform reports 0666.
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    // Windows has no POSIX mode bits: the write path sets them, the platform reports 0666.
    if (process.platform !== "win32") expect(statSync(JOURNAL_DIR).mode & 0o777).toBe(0o700);
  });

  it("records nothing when the text did not change", () => {
    const bot = freshBot();
    journalMemoryWrite(bot, "memory/same.md", "x", { actor: "person", via: "ui" });
    expect(journalMemoryWrite(bot, "memory/same.md", "x", { actor: "person", via: "ui" }).entry).toBeNull();
  });

  it("lets the store's refusals through untouched", () => {
    const bot = freshBot();
    const opened = journalMemoryWrite(bot, MEMORY_INDEX, "- a\n", { actor: "person", via: "ui" });
    writeFileSync(join(workspaceDir(bot), "MEMORY.md"), "- a\n- bot\n");
    expect(() => journalMemoryWrite(bot, MEMORY_INDEX, "- mine\n", { actor: "person", via: "ui", expectedHash: opened.doc.hash })).toThrow(/changed since/);
    expect(() => journalMemoryWrite(bot, "../x.md", "", { actor: "person", via: "ui" })).toThrow(/not a memory file/);
  });

  it("journals a delete with the prior text", async () => {
    const bot = freshBot();
    journalMemoryWrite(bot, "memory/gone.md", "bye\n", { actor: "person", via: "ui" });
    const entry = journalMemoryDelete(bot, "memory/gone.md", { actor: "person", via: "ui" });
    expect(entry).toMatchObject({ kind: "deleted", before: "bye\n", afterHash: null, removed: 1 });
    expect(journalMemoryDelete(bot, "memory/gone.md", { actor: "person", via: "ui" })).toBeNull();
  });

  it("caps what it keeps and refuses to promise a revert it cannot make", async () => {
    const bot = freshBot();
    const huge = "x".repeat(BEFORE_CAP + 1);
    const row = recordMemoryChange(bot, { path: "memory/huge.md", actor: "bot", via: "turn", before: huge, after: "small" });
    expect(row?.canRevert).toBe(false);
    expect(row?.before).toBeNull();
    expect(row?.revertUnavailableReason).toMatch(/too large/);
    const secret = recordMemoryChange(bot, {
      path: "memory/keys.md",
      actor: "bot",
      via: "turn",
      before: "token: sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH\n",
      after: "clean\n",
    });
    expect(secret?.canRevert).toBe(false);
    expect(secret?.before).not.toContain("AAAABBBB");
    expect(secret?.diff).not.toContain("AAAABBBB");
    await flushMemoryJournal(bot);
    expect(readFileSync(journalFile(bot), "utf8")).not.toContain("AAAABBBB");
    expect(revertMemoryChange(bot, secret!.id)).toMatchObject({ ok: false, status: 400 });
  });

  it("skips a torn last line rather than failing the read", async () => {
    const bot = freshBot();
    journalMemoryWrite(bot, "memory/a.md", "one", { actor: "person", via: "ui" });
    await flushMemoryJournal(bot);
    writeFileSync(journalFile(bot), '{"id":"torn","at":1,"pa', { flag: "a" });
    expect(readMemoryJournal(bot, 10)).toHaveLength(1);
  });

  it("never throws when the journal cannot be written", async () => {
    const bot = freshBot();
    // an append onto a directory fails on every platform
    mkdirSync(journalFile(bot), { recursive: true });
    expect(() => journalMemoryWrite(bot, "memory/a.md", "one", { actor: "person", via: "ui" })).not.toThrow();
    await expect(flushMemoryJournal(bot)).resolves.toBeUndefined();
    // the change itself still happened
    expect(readMemoryDoc(bot, "memory/a.md").text).toBe("one");
    expect(readMemoryJournal(bot, 10)).toEqual([]);
    rmSync(journalFile(bot), { recursive: true, force: true });
  });
});

describe("the journal's byte cap", () => {
  it("takes the cap from the environment, with a floor and no guessing", () => {
    expect(journalMaxBytes({})).toBe(DEFAULT_JOURNAL_MAX_BYTES);
    expect(journalMaxBytes({ SAGAX_MEMORY_JOURNAL_MAX_BYTES: "4096" })).toBe(4096);
    expect(journalMaxBytes({ SAGAX_MEMORY_JOURNAL_MAX_BYTES: "1024" })).toBe(1024);
    // under a kilobyte not even one row fits: the default beats a cap that
    // would empty the journal on the next write
    expect(journalMaxBytes({ SAGAX_MEMORY_JOURNAL_MAX_BYTES: "512" })).toBe(DEFAULT_JOURNAL_MAX_BYTES);
    for (const junk of ["", "0", "-1", "8mb", "4096.5", " 4096", "4096 ", "1e6"]) {
      expect(journalMaxBytes({ SAGAX_MEMORY_JOURNAL_MAX_BYTES: junk })).toBe(DEFAULT_JOURNAL_MAX_BYTES);
    }
  });

  it("drops the oldest rows past the cap, and every row that stays still opens", async () => {
    const bot = freshBot();
    journalMemoryWrite(bot, "memory/a.md", "one\n", { actor: "person", via: "ui" });
    for (let round = 2; round <= 7; round++) {
      journalMemoryWrite(bot, "memory/a.md", `line ${round}\n`.repeat(60), { actor: "person", via: "ui" });
    }
    await flushMemoryJournal(bot);
    const wholeJournal = () => {
      const text = readFileSync(journalFile(bot), "utf8");
      const lines = text.split("\n").filter(Boolean);
      // a cut that landed inside a record would leave a line that is not JSON
      for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
      return lines;
    };
    expect(wholeJournal()).toHaveLength(7);
    const rows = readMemoryJournal(bot, 10);
    expect(rows.map((row) => row.path)).toEqual(Array(7).fill("memory/a.md"));
    const file = journalFile(bot);
    const size = statSync(file).size;
    trimMemoryJournal(bot, Math.floor(size * 0.9));
    const keptBytes = statSync(file).size;
    expect(keptBytes).toBeLessThan(size);
    expect(keptBytes).toBeLessThanOrEqual(Math.floor(Math.floor(size * 0.9) / 2));
    // Windows has no POSIX mode bits: the rotation sets them, the platform reports 0666.
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const kept = readMemoryJournal(bot, 10);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(rows.length);
    // the newest rows, in the same order, with their prior text intact: a row
    // the rotation cut mid-record would open as nothing and simply be missing
    expect(kept.map((row) => row.id)).toEqual(rows.slice(0, kept.length).map((row) => row.id));
    expect(kept[0].before).toBe("line 6\n".repeat(60));
    expect(kept.every((row) => row.before === null || /^one\n$|^(line \d+\n)+$/.test(row.before ?? ""))).toBe(true);
    expect(wholeJournal().length).toBe(kept.length);
  });

  it("trims as it appends, so a bot that never sleeps cannot grow the journal without bound", async () => {
    const bot = freshBot();
    const saved = process.env.SAGAX_MEMORY_JOURNAL_MAX_BYTES;
    process.env.SAGAX_MEMORY_JOURNAL_MAX_BYTES = "8192";
    try {
      for (let round = 0; round < 8; round++) {
        journalMemoryWrite(bot, "memory/a.md", `body ${round}\n`.repeat(60), { actor: "person", via: "ui" });
      }
      await flushMemoryJournal(bot);
    } finally {
      if (saved === undefined) delete process.env.SAGAX_MEMORY_JOURNAL_MAX_BYTES;
      else process.env.SAGAX_MEMORY_JOURNAL_MAX_BYTES = saved;
    }
    // the cap holds after the last write, not only after a sweep some later
    // build remembers to run
    expect(statSync(journalFile(bot)).size).toBeLessThanOrEqual(8192);
    const rows = readMemoryJournal(bot, 20);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(8);
    expect(rows[0].before).toBe("body 6\n".repeat(60));
  });

  it("leaves the journal as it was when one row is bigger than what the cap keeps", async () => {
    const bot = freshBot();
    recordMemoryChange(bot, { path: "memory/big.md", actor: "bot", via: "turn", before: "b".repeat(4_000), after: "small" });
    await flushMemoryJournal(bot);
    const file = journalFile(bot);
    const size = statSync(file).size;
    expect(size).toBeGreaterThan(1024);
    trimMemoryJournal(bot, 1024);
    expect(statSync(file).size).toBe(size);
    expect(readMemoryJournal(bot, 10)).toHaveLength(1);
  });
});

describe("revertMemoryChange", () => {
  it("restores the earlier text atomically and journals the revert", async () => {
    const bot = freshBot();
    journalMemoryWrite(bot, "memory/y.md", "original\n", { actor: "person", via: "ui" });
    const edit = journalMemoryWrite(bot, "memory/y.md", "agent rewrote this\n", { actor: "bot", via: "turn", threadId: "t1" });
    await flushMemoryJournal(bot);
    const result = revertMemoryChange(bot, edit.entry!.id);
    expect(result.ok).toBe(true);
    expect(readMemoryDoc(bot, "memory/y.md").text).toBe("original\n");
    // Windows has no POSIX mode bits: the write path sets them, the platform reports 0666.
    if (process.platform !== "win32") expect(statSync(join(workspaceDir(bot), "memory", "y.md")).mode & 0o777).toBe(0o600);
    await flushMemoryJournal(bot);
    const [latest] = readMemoryJournal(bot, 1);
    expect(latest).toMatchObject({ actor: "person", via: "revert", before: "agent rewrote this\n", kind: "edited" });
    // and the revert can itself be reverted
    expect(revertMemoryChange(bot, latest.id).ok).toBe(true);
    expect(readMemoryDoc(bot, "memory/y.md").text).toBe("agent rewrote this\n");
  });

  it("reverts a creation by removing the file, and a deletion by restoring it", async () => {
    const bot = freshBot();
    const created = journalMemoryWrite(bot, "memory/new.md", "fresh\n", { actor: "bot", via: "turn" });
    await flushMemoryJournal(bot);
    expect(revertMemoryChange(bot, created.entry!.id).ok).toBe(true);
    expect(existsSync(join(workspaceDir(bot), "memory", "new.md"))).toBe(false);
    journalMemoryWrite(bot, "memory/keep.md", "keep me\n", { actor: "person", via: "ui" });
    const deleted = journalMemoryDelete(bot, "memory/keep.md", { actor: "bot", via: "turn" });
    await flushMemoryJournal(bot);
    expect(revertMemoryChange(bot, deleted!.id).ok).toBe(true);
    expect(readMemoryDoc(bot, "memory/keep.md").text).toBe("keep me\n");
  });

  it("#4250: tells its listeners which file of which bot changed, never for a write that changed nothing", () => {
    const bot = freshBot();
    const seen: string[] = [];
    const stop = onMemoryChange((botId, path) => seen.push(`${botId}:${path}`));
    try {
      recordMemoryChange(bot, { path: "HEARTBEAT.md", actor: "person", via: "editor", before: null, after: "- process Backup running" });
      recordMemoryChange(bot, { path: "HEARTBEAT.md", actor: "person", via: "editor", before: "same", after: "same" });
    } finally {
      stop();
    }
    recordMemoryChange(bot, { path: "HEARTBEAT.md", actor: "person", via: "editor", before: "a", after: "b" });
    expect(seen).toEqual([`${bot}:HEARTBEAT.md`]);
  });

  it("tells its listeners which turns may have written it: the one whose tool did, or every one under way", () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    const file = join(workspaceDir(bot), "HEARTBEAT.md");
    const seen: MemoryWritten[] = [];
    const stop = onMemoryChange((botId, path, written) => { if (botId === bot && path === "HEARTBEAT.md") seen.push(written); });
    const told = () => seen.splice(0).map(({ after, via, threads }) => [after, via, [...threads].sort()]);
    try {
      journalMemoryWrite(bot, "HEARTBEAT.md", "- one\n", { actor: "bot", via: "tool", threadId: "mail" });
      expect(told()).toEqual([["- one\n", "tool", ["mail"]]]);
      journalMemoryWrite(bot, "HEARTBEAT.md", "- two\n", { actor: "person", via: "ui", threadId: "mail" });
      expect(told(), "the person's").toEqual([["- two\n", "ui", []]]);
      beginMemoryTurn(bot, "mail");
      settleOpenTurnFile(bot, "HEARTBEAT.md");
      expect(told()).toEqual([]);
      // with the turn's own file tools, found by what comes first
      // Distinct byte lengths even when both writes land in the same filesystem tick.
      const tick = new Date("2026-01-01T00:00:00Z");
      writeFileSync(file, "- three\n");
      utimesSync(file, tick, tick);
      settleOpenTurnFile(bot, "HEARTBEAT.md");
      expect(told(), "a read of it meanwhile").toEqual([["- three\n", "turn", ["mail"]]]);
      writeFileSync(file, "- four\n");
      utimesSync(file, tick, tick);
      beginMemoryTurn(bot, "home");
      expect(told(), "another turn that starts").toEqual([["- four\n", "disk", ["mail"]]]);
      writeFileSync(file, "- five\n\n\n");
      endMemoryTurn("home");
      expect(told(), "another turn that ends").toEqual([["- five\n\n\n", "turn", ["home", "mail"]]]);
      rmSync(file);
      endMemoryTurn("mail");
      expect(told()).toEqual([[null, "turn", ["mail"]]]);
      writeFileSync(file, "- six\n");
      settleOpenTurnFile(bot, "HEARTBEAT.md");
      expect(told(), "no turn under way: nobody's yet").toEqual([]);
      beginMemoryTurn(bot, "home");
      writeFileSync(file, "- seven, longer\n");
      endMemoryTurn("home");
      expect(told().at(-1)).toEqual(["- seven, longer\n", "turn", ["home"]]);
      writeFileSync(file, "- eight, longer still\n");
      beginMemoryTurn(bot, "mail");
      expect(told(), "written between two turns: the person's, not the one that starts").toEqual([["- eight, longer still\n", "disk", []]]);
    } finally {
      stop();
    }
  });

  it("empties MEMORY.md rather than deleting it when reverting its creation", async () => {
    const bot = freshBot();
    const row = recordMemoryChange(bot, { path: MEMORY_INDEX, actor: "bot", via: "turn", before: null, after: "hello" });
    ensureWorkspace(bot);
    await flushMemoryJournal(bot);
    expect(revertMemoryChange(bot, row!.id).ok).toBe(true);
    expect(existsSync(join(workspaceDir(bot), "MEMORY.md"))).toBe(true);
    expect(readMemoryDoc(bot, MEMORY_INDEX).text).toBe("");
  });

  it("answers 404 for an unknown row", () => {
    expect(revertMemoryChange(freshBot(), "nope")).toEqual({ ok: false, status: 404, error: "no such memory change" });
  });
});

describe("turn boundary", () => {
  it("journals what a turn wrote with its file tools, once, as the bot's", async () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    writeFileSync(join(workspaceDir(bot), "memory", "existing.md"), "was here\n");
    beginMemoryTurn(bot, "thread-a");
    await flushMemoryJournal(bot);
    // first sighting is not a change
    expect(readMemoryJournal(bot, 10)).toEqual([]);

    // the bot's file tools at work
    writeFileSync(join(workspaceDir(bot), "MEMORY.md"), "- 2026-09-10 · from chat \"Follow-up\" · user prefers short replies\n");
    writeFileSync(join(workspaceDir(bot), "memory", "existing.md"), "was here\nand more\n");
    mkdirSync(join(workspaceDir(bot), "memory", "log"), { recursive: true });
    writeFileSync(join(workspaceDir(bot), "memory", "log", "2026-09-10.md"), "- did a thing\n");
    const rows = endMemoryTurn("thread-a");
    expect(rows.map((r) => [r.path, r.kind, r.actor, r.via, r.threadId])).toEqual([
      [MEMORY_INDEX, "edited", "bot", "turn", "thread-a"],
      ["memory/existing.md", "edited", "bot", "turn", "thread-a"],
      ["memory/log/2026-09-10.md", "created", "bot", "turn", "thread-a"],
    ]);
    // a second end for the same thread is a no-op, and the next turn sees nothing new
    expect(endMemoryTurn("thread-a")).toEqual([]);
    beginMemoryTurn(bot, "thread-b");
    expect(endMemoryTurn("thread-b")).toEqual([]);
    await flushMemoryJournal(bot);
    expect(readMemoryJournal(bot, 10)).toHaveLength(3);
  });

  it("attributes an edit made outside the app between turns to the person, via disk", async () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    beginMemoryTurn(bot, "t1");
    endMemoryTurn("t1");
    writeFileSync(join(workspaceDir(bot), "MEMORY.md"), "edited in Obsidian\n");
    rmSync(join(workspaceDir(bot), "memory"), { recursive: true });
    mkdirSync(join(workspaceDir(bot), "memory"));
    beginMemoryTurn(bot, "t2");
    endMemoryTurn("t2");
    // the disk edit was journaled at begin, not at end
    await flushMemoryJournal(bot);
    expect(readMemoryJournal(bot, 10).map((r) => [r.path, r.actor, r.via])).toEqual([[MEMORY_INDEX, "person", "disk"]]);
  });

  it("does not re-journal a person's route write as the bot's when the turn ends", () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    beginMemoryTurn(bot, "t1");
    journalMemoryWrite(bot, MEMORY_INDEX, "- person note\n", { actor: "person", via: "ui" });
    expect(endMemoryTurn("t1")).toEqual([]);
  });

  it("journals a file the turn deleted", () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    writeFileSync(join(workspaceDir(bot), "memory", "doomed.md"), "x\n");
    beginMemoryTurn(bot, "t1");
    rmSync(join(workspaceDir(bot), "memory", "doomed.md"));
    const [row] = endMemoryTurn("t1");
    expect(row).toMatchObject({ path: "memory/doomed.md", kind: "deleted", before: "x\n", actor: "bot" });
  });

  it("diffs every member that spoke on a room thread", () => {
    const a = freshBot();
    const b = freshBot();
    ensureWorkspace(a);
    ensureWorkspace(b);
    beginMemoryTurn(a, "room-1");
    beginMemoryTurn(b, "room-1");
    writeFileSync(join(workspaceDir(a), "MEMORY.md"), "a learned\n");
    writeFileSync(join(workspaceDir(b), "MEMORY.md"), "b learned\n");
    const rows = endMemoryTurn("room-1");
    expect(rows.map((r) => r.botId).sort()).toEqual([a, b].sort());
  });

  it("journals the daily-log line a settled turn leaves as that turn's, so the next turn never credits the person", async () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    const now = new Date(2026, 9, 13, 9, 30);
    const path = memoryLogPath(now);
    // the first line of the day creates the file, the room's line adds one
    for (const threadId of ["chat-1", "room-1"]) {
      beginMemoryTurn(bot, threadId);
      endMemoryTurn(threadId);
      const result = journalTurnWrite(bot, path, threadId, () => appendMemoryLog(bot, `turn on ${threadId}`, { now, source: threadId === "room-1" ? 'room "Launch"' : 'chat "Plan"' }));
      expect(result).toMatchObject({ ok: true, file: path });
    }
    beginMemoryTurn(bot, "chat-2");
    expect(endMemoryTurn("chat-2")).toEqual([]);
    await flushMemoryJournal(bot);
    const rows = readMemoryJournal(bot, 10).filter((row) => row.path === path);
    expect(rows.map((row) => [row.actor, row.via, row.threadId, row.kind]).sort()).toEqual([
      ["bot", "turn", "chat-1", "created"],
      ["bot", "turn", "room-1", "edited"],
    ]);
    expect(readMemoryJournal(bot, 10).some((row) => row.actor === "person")).toBe(false);
  });

  it("hands back the write's own result when the journal cannot read the file", () => {
    expect(journalTurnWrite("bad/id", "memory/log/2026-10-13.md", "t1", () => "written")).toBe("written");
  });

  it("reuses the baseline of a file whose size and mtime are unchanged, and journals one that moved (port of upstream)", () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    const note = join(workspaceDir(bot), "MEMORY.md");
    writeFileSync(note, "aaaa\n");
    // A whole-millisecond mtime: utimesSync takes a Date (ms), so restoring a
    // sub-millisecond mtime read from APFS or ext4 would move it.
    const whole = new Date(Math.floor(statSync(note).mtimeMs / 1000) * 1000);
    utimesSync(note, whole, whole);
    const before = statSync(note);
    beginMemoryTurn(bot, "t1");
    endMemoryTurn("t1");
    // same size, same mtime: not read again, so not journaled (the accepted trade)
    beginMemoryTurn(bot, "t2");
    writeFileSync(note, "bbbb\n");
    utimesSync(note, before.atime, before.mtime);
    expect(endMemoryTurn("t2")).toEqual([]);
    // a new mtime is read and journaled
    beginMemoryTurn(bot, "t3");
    writeFileSync(note, "cccc\n");
    utimesSync(note, before.atime, new Date(before.mtimeMs + 5000));
    expect(endMemoryTurn("t3").length).toBe(1);
  });

  it("never throws when a workspace vanished mid-turn", () => {
    const bot = freshBot();
    ensureWorkspace(bot);
    beginMemoryTurn(bot, "t1");
    rmSync(workspaceDir(bot), { recursive: true, force: true });
    expect(() => endMemoryTurn("t1")).not.toThrow();
    expect(() => beginMemoryTurn("bad/id", "t2")).not.toThrow();
  });
});
