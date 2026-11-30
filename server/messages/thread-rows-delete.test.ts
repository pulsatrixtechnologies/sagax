// #5949: a thread's receipts are reached through the primary key, never by a
// scan of the receipts table (one scan per thread held a server for minutes).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, deleteThreads, putCommandReceipt, readCommandReceipt, writeThreadRead } from "./message-db.ts";
import { receiptKinds } from "./thread-rows-delete.ts";

/** The tables that grow with a server's history: a statement that scans one, once per thread, held a server for minutes. */
const GROWING = /\bSCAN (command_receipts|messages|chat_followups|thread_state|thread_reads|thread_keys)\b/;

describe("a thread's rows (#5949)", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("runs only index lookups: every statement prepared to delete a thread, planned, never a scan", () => {
    putCommandReceipt("digest.append", "t1:turn-1", "{}", 1);
    putCommandReceipt("agent.send_prompt", "person:ana|s-1", "{}", 1);
    writeThreadRead("t1", "person:ana", "m-1", 1);
    // the statements prepared while deleteThreads runs, on its own connection (a fresh one: nothing cached)
    closeMessageDb();
    readCommandReceipt("digest.append", "t1:turn-1");
    const prepared: string[] = [];
    const prepare = DatabaseSync.prototype.prepare;
    const spy = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (this: DatabaseSync, sql: string) {
      prepared.push(sql);
      return prepare.call(this, sql);
    });
    try {
      deleteThreads(["t1"]);
    } finally {
      spy.mockRestore();
    }
    expect(readCommandReceipt("digest.append", "t1:turn-1")).toBeNull();
    closeMessageDb();
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try {
      const plans = prepared.filter((sql) => /^\s*(DELETE|SELECT|UPDATE)\b/i.test(sql)).map((sql) => ({
        sql,
        plan: (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((row) => row.detail).join("; "),
      }));
      const receipts = plans.filter(({ sql }) => /DELETE FROM command_receipts/i.test(sql));
      expect(receipts).not.toEqual([]);
      for (const { plan } of receipts) expect(plan).toMatch(/^SEARCH command_receipts USING (COVERING )?INDEX sqlite_autoindex_command_receipts_1 \(kind=\? AND key>\? AND key<\?\)/);
      for (const { sql, plan } of plans) expect(plan, sql).not.toMatch(GROWING);
    } finally {
      db.close();
    }
  });

  it("finds every kind and takes only the deleted threads' receipts", () => {
    for (const [kind, key] of [
      ["digest.append", "t1:turn-1"], ["digest.files", "t1:turn-1"], ["hook.ingest", "t1:tool-9"], ["compaction.append", "t1:m-3:m-1"],
      ["digest.append", "t2:turn-1"], ["digest.append", "t10:turn-1"], ["digest.append", "t1x:turn-1"], ["agent.send_prompt", "person:ana|s-1"],
    ] as const) putCommandReceipt(kind, key, "{}", 1);
    closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try {
      expect(receiptKinds(raw)).toEqual(["agent.send_prompt", "compaction.append", "digest.append", "digest.files", "hook.ingest"]);
    } finally {
      raw.close();
    }
    deleteThreads(["t1", "t2"]);
    expect(readCommandReceipt("digest.append", "t1:turn-1")).toBeNull();
    expect(readCommandReceipt("digest.files", "t1:turn-1")).toBeNull();
    expect(readCommandReceipt("hook.ingest", "t1:tool-9")).toBeNull();
    expect(readCommandReceipt("compaction.append", "t1:m-3:m-1")).toBeNull();
    expect(readCommandReceipt("digest.append", "t2:turn-1")).toBeNull();
    // another thread whose id starts the same way, and a receipt keyed otherwise, stay
    expect(readCommandReceipt("digest.append", "t10:turn-1")).not.toBeNull();
    expect(readCommandReceipt("digest.append", "t1x:turn-1")).not.toBeNull();
    expect(readCommandReceipt("agent.send_prompt", "person:ana|s-1")).not.toBeNull();
  });
});
