// #5949: a thread's receipts are reached through the primary key, never by a
// scan of the receipts table (one scan per thread held a server for minutes).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, deleteThreads, putCommandReceipt, readCommandReceipt } from "./message-db.ts";
import { receiptKinds, THREAD_RECEIPTS_DELETE } from "./thread-rows-delete.ts";

describe("a thread's rows (#5949)", () => {
  beforeEach(() => {
    closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("deletes a thread's receipts by a range of the primary key, never a scan", () => {
    putCommandReceipt("digest.append", "t1:turn-1", "{}", 1);
    closeMessageDb();
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try {
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${THREAD_RECEIPTS_DELETE}`).all("digest.append", "t1:", "t1;") as Array<{ detail: string }>)
        .map((row) => row.detail).join("; ");
      expect(plan).toMatch(/^SEARCH command_receipts USING (COVERING )?INDEX sqlite_autoindex_command_receipts_1 \(kind=\? AND key>\? AND key<\?\)/);
      expect(plan).not.toMatch(/SCAN/);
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
