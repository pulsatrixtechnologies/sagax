// A bundle is kept as its conversation is (#8850): sealed at rest under the
// conversation's key (docs/content-encryption.md), and left out of a
// workspace backup when the conversation is confidential
// (docs/confidential-threads.md). Its removal at the conversation's deletion
// is in lid-capture.test.ts and, on a running server, in
// server/threads/confidential-threads-solo.e2e.test.ts.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { atRestInfoSync, noteAtRestWrite, readAtRestSync, registerAtRestRoot, resetAtRestState, runAtRestMigration, setAtRestGrace } from "../encryption/content-at-rest.ts";
import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { closeMessageDb, closeMessageSearch, configureContentEncryption } from "../messages/message-db.ts";
import { ADA, Desk, THREAD, lidWorld } from "../testing/lid-handoff-desk.ts";
import { confidentialBackupPath, createWorkspaceBackup, stageWorkspaceBackup } from "../workspace-backup.ts";
import { captureSleepWork } from "./lid-capture.ts";
import { createLidReturnHost } from "./lid-return-host.ts";

const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const everyFile = (dir: string): string[] => (!existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? everyFile(join(dir, entry.name)) : [join(dir, entry.name)])));
const raw = (file: string) => readFileSync(file).toString("latin1");

describe("a bundle at rest", () => {
  beforeEach(async () => {
    await closeMessageSearch();
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
    process.env.SAGAX_MCP_OAUTH_KEY = "cd".repeat(32);
    resetAtRestState();
    setAtRestGrace(0);
    configureContentEncryption({
      mode: "on",
      autoMigrate: false,
      resolveBotOwner: () => WORKSPACE_OWNER,
      resolveOwner: () => ({ owner: WORKSPACE_OWNER, confidential: false }),
    });
  });
  afterEach(async () => {
    resetAtRestState();
    await closeMessageSearch();
    closeMessageDb();
    delete process.env.SAGAX_MCP_OAUTH_KEY;
  });

  it("its text, its destination paths and the return's notes are sealed under the conversation's key, and the files still come back", async () => {
    // The server's own place for bundles (DATA_DIR/lid-handoff, beside the
    // devices file) and its own conversation side, with the server's at-rest
    // reader, note and root registration, as server/index.ts gives them.
    const noted: string[] = [];
    const rows: string[] = [];
    const made = lidWorld({ home: DATA_DIR, now: 1_000_000 }, createLidReturnHost(() => ({
      store: { bot: (id: string) => ({ id }), taskByThread: () => ({}), groupByThread: () => undefined, appendMessage: (_threadId: string, message: { tool: { name: string } }) => { rows.push(message.tool.name); } },
      languageOfPerson: () => "en",
      botThreadReadable: () => true,
      groupVisible: () => true,
      customRules: { rulesOf: () => [] },
      ownerApprovals: { rulesOf: () => [] },
      ruleProductsOf: () => ({}),
      effectiveBotOwner: () => ADA,
      readAtRestSync,
      noteAtRestWrite(path: string, scope: { thread: string }) {
        if (scope.thread === THREAD) noted.push(path);
        noteAtRestWrite(path, scope);
      },
      registerAtRestRoot,
    })));
    cleanup.push(() => made.bridges.close());
    const maple = new Desk(made, ADA, "ada-1", "Maple");
    cleanup.push(() => maple.remove());
    const secret = "orchid-velvet-harbor, the plan nobody else reads\n";
    maple.connect();
    void maple.write(maple.path("secret-plan.txt"), secret);
    void maple.write(maple.path("second.txt"), "second file\n");
    expect(maple.sleep(1).sleepSequence).toBe(1);
    const files = everyFile(made.root);
    expect(noted.slice().sort()).toEqual(files.slice().sort());
    expect(files.map((file) => basename(file)).sort()).toEqual(["bundle.json", "f1", "f2", "resume.json"]);

    await runAtRestMigration({ sliceMs: Infinity });
    for (const file of files) {
      expect(atRestInfoSync(file)?.sealed, file).toBe(true);
      expect(raw(file), file).not.toContain("orchid-velvet-harbor");
      expect(raw(file), file).not.toContain("secret-plan.txt");
      if (process.platform !== "win32") expect(statSync(file).mode & 0o077, file).toBe(0);
    }
    // Each under its conversation's folder: the key it is sealed with is that conversation's.
    expect(files.every((file) => file.split(sep).includes(THREAD))).toBe(true);

    // A return cut after its first write ran, before its answer, leaves notes that name a path: sealed too.
    maple.connect();
    await maple.work(async (operation) => {
      if (operation.action !== "write_file") return undefined;
      await maple.run(operation);
      return "drop";
    });
    maple.quit();
    await new Promise((resolve) => setImmediate(resolve));
    const notes = everyFile(made.root).find((file) => basename(file) === "return.json")!;
    expect(notes).toBeDefined();
    expect(noted).toContain(notes);
    await runAtRestMigration({ sliceMs: Infinity });
    expect(atRestInfoSync(notes)?.sealed).toBe(true);
    expect(raw(notes)).not.toContain("secret-plan.txt");

    // The sealed bundle and its sealed notes are read back: each file returns, once,
    // and the copy the cut return had made is known by its note.
    maple.connect();
    await maple.work();
    expect(maple.files()).toEqual(["second.txt", "secret-plan.txt"]);
    expect(maple.text("secret-plan.txt")).toBe(secret);
    expect(everyFile(made.root)).toEqual([]);
    expect(rows.join("\n")).toContain(maple.path("secret-plan.txt"));
    expect(rows.join("\n")).toContain(maple.path("second.txt"));
  });
});

describe("a bundle in a workspace backup", () => {
  const PASSWORD = "correct horse battery staple";

  it("names a confidential conversation's bundle as one of its paths", () => {
    const confidential = new Map([["secret", "bot"]]);
    const none = new Set<string>();
    expect(confidentialBackupPath("lid-handoff/p-0123/secret/computer/turn-1/bundle.json", confidential, none)).toBe(true);
    expect(confidentialBackupPath("lid-handoff/p-0123/secret/computer/turn-1/workspace/f1", confidential, none)).toBe(true);
    expect(confidentialBackupPath("lid-handoff/p-0123/secret/computer/.turn-1.incoming/workspace/f1", confidential, none)).toBe(true);
    expect(confidentialBackupPath("lid-handoff/p-0123/secret", confidential, none)).toBe(true);
    expect(confidentialBackupPath("lid-handoff/p-0123/plain/computer/turn-1/bundle.json", confidential, none)).toBe(false);
    expect(confidentialBackupPath("lid-handoff/p-0123", confidential, none)).toBe(false);
    // The conversation is the third part of the path, never another one.
    expect(confidentialBackupPath("lid-handoff/secret/plain/computer/turn-1/bundle.json", confidential, none)).toBe(false);
    expect(confidentialBackupPath("tool-results/secret/big.txt", confidential, none)).toBe(true);
    expect(confidentialBackupPath("tool-results/plain/secret", confidential, none)).toBe(false);
  });

  it("a backup taken while bundles wait carries an ordinary conversation's and never a confidential one's", async () => {
    const source = mkdtempSync(join(tmpdir(), "lid-backup-"));
    cleanup.push(() => rmSync(source, { recursive: true, force: true }));
    writeFileSync(join(source, "bots.json"), JSON.stringify([{ id: "bot", threadId: "plain", tasks: [{ threadId: "plain" }, { threadId: "secret", confidential: true }] }]));
    const job = (threadId: string, text: string) => ({ id: `job-${threadId}`, operation: { action: "write_file" as const, path: `/Users/person/${threadId}.txt`, content: text, encoding: "utf8" as const }, sent: false, threadId, botId: "bot" });
    captureSleepWork({ handoffRoot: join(source, "lid-handoff"), person: ADA, computerId: "0123456789abcdef", sequence: 1, jobs: [job("plain", "ORDINARY-BUNDLE-TEXT"), job("secret", "CONFIDENTIAL-BUNDLE-TEXT")] });
    expect(everyFile(join(source, "lid-handoff")).map((file) => readFileSync(file, "utf8")).join("\n")).toContain("CONFIDENTIAL-BUNDLE-TEXT");

    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const staging = join(source, ".backups", staged.id, "staged");
    const paths = (JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8")) as { entries: Array<{ path: string }> }).entries.map((entry) => entry.path);
    const texts = paths.filter((path) => statSync(join(staging, "data", path)).isFile()).map((path) => readFileSync(join(staging, "data", path), "utf8")).join("\n");
    expect(texts).toContain("ORDINARY-BUNDLE-TEXT");
    expect(texts).not.toContain("CONFIDENTIAL-BUNDLE-TEXT");
    expect(texts).not.toContain("/Users/person/secret.txt");
    const bundles = paths.filter((path) => path.startsWith("lid-handoff/"));
    expect(bundles.filter((path) => path.split("/")[2] === "secret")).toEqual([]);
    expect(bundles.some((path) => path.split("/")[2] === "plain")).toBe(true);
  }, 120_000);
});
