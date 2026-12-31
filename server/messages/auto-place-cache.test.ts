// #11380: the last auto place of every thread is read for every bot snapshot,
// so its cost is bounded by rows decoded, never by the length of a transcript.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { DATA_DIR } from "../config.ts";
import { workspaceLineName } from "../../shared/workspace-line.ts";
import { createRunPendingApprovalExpirySweep } from "../index-leaves/runPendingApprovalExpirySweep.ts";
import type { Message } from "../store.ts";
import {
  closeMessageDb, closeMessageSearch, configureContentEncryption, decodedRowCount, deleteMessage, eraseContentOwner, hasUnprojectedSealedRows, insertMessage, readLastAutoPlace,
  reprojectSealedRows, runContentMigration, takeSettledAutoPlaces, updateMessage,
} from "./message-db.ts";

const activity = (id: string, name: string, tool: Partial<NonNullable<Message["tool"]>> = {}): Message =>
  ({ id, role: "bot", kind: "activity", at: 1_000, tool: { name, ok: true, ...tool } }) as Message;
const place = (id: string, target: "cloud" | "this_computer" | "browser") => activity(id, workspaceLineName({ target }));
const fill = (threadId: string, rows: number, from = 0) => {
  for (let i = from; i < from + rows; i++) insertMessage(threadId, activity(`a${i}`, "Bash", { input: `{"command":"step ${i}"}` }));
};
const decodedBy = <T>(read: () => T): { value: T; decoded: number } => {
  const before = decodedRowCount();
  const value = read();
  return { value, decoded: decodedRowCount() - before };
};
const reset = async () => {
  await closeMessageSearch();
  closeMessageDb();
};
/** As a start does: a new handle, nothing remembered. */
const restart = () => closeMessageDb();

const THREADS = 20;
const ROWS = 100;

describe.each(["on", "off"] as const)("last auto place, content encryption %s", (mode) => {
  beforeEach(async () => {
    await reset();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
    configureContentEncryption({ mode, autoMigrate: false });
  });
  afterEach(reset);

  it("decodes nothing for threads that never had one, at the first read after a start and after a new row", () => {
    const threads = Array.from({ length: THREADS }, (_, i) => `t${i}`);
    for (const threadId of threads) fill(threadId, ROWS);
    restart();
    expect(decodedBy(() => threads.map(readLastAutoPlace))).toEqual({ value: threads.map(() => null), decoded: 0 });
    fill("t0", 1, ROWS);
    expect(decodedBy(() => readLastAutoPlace("t0"))).toEqual({ value: null, decoded: 0 });
  });

  it("decodes one row for a thread whose place is far back in its transcript", () => {
    insertMessage("t1", place("first", "browser"));
    insertMessage("t1", place("last", "cloud"));
    fill("t1", ROWS);
    restart();
    expect(decodedBy(() => readLastAutoPlace("t1"))).toEqual({ value: "cloud", decoded: 1 });
  });

  it("follows a switch that fails, then succeeds, then goes away", () => {
    insertMessage("t1", place("line", "cloud"));
    const move = (ok: boolean) => activity("move", "sagax-computer__computer_select", { input: '{"target":"this_computer"}', ok });
    insertMessage("t1", move(false));
    expect(readLastAutoPlace("t1")).toBe("cloud");
    updateMessage("t1", move(true));
    expect(readLastAutoPlace("t1")).toBe("this_computer");
    deleteMessage("t1", "move");
    expect(readLastAutoPlace("t1")).toBe("cloud");
  });
});

describe("last auto place in a sealed store from before its flag", () => {
  /** The rows as version 3 of the projection wrote them. */
  const older = () => {
    closeMessageDb();
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    db.exec("UPDATE messages SET json = json_remove(json_set(json, '$.v', 3), '$.autoPlace')");
    db.close();
  };
  beforeEach(async () => {
    await reset();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
    configureContentEncryption({ mode: "on", autoMigrate: false });
  });
  afterEach(reset);

  it("forgets cached places after erasing their owner", () => {
    insertMessage("moved", place("p1", "cloud"));
    expect(readLastAutoPlace("moved")).toBe("cloud");
    expect(eraseContentOwner(WORKSPACE_OWNER).rows).toBe(1);
    expect(readLastAutoPlace("moved")).toBeNull();
  });

  it("decodes nothing at the first read, then gives every place back once the rows are rewritten", async () => {
    insertMessage("moved", place("p1", "browser"));
    insertMessage("moved", place("p2", "cloud"));
    fill("moved", ROWS);
    fill("never", ROWS);
    older();
    expect(decodedBy(() => ["moved", "never"].map(readLastAutoPlace))).toEqual({ value: [null, null], decoded: 0 });
    // a place written since is known at once
    insertMessage("fresh", place("p", "this_computer"));
    expect(readLastAutoPlace("fresh")).toBe("this_computer");
    let batches = 0;
    expect(await reprojectSealedRows(async () => { batches += 1; })).toBe(2 * ROWS + 2);
    expect(batches).toBeGreaterThan(1);
    expect(hasUnprojectedSealedRows()).toBe(false);
    expect(takeSettledAutoPlaces()).toEqual(["moved"]);
    expect(takeSettledAutoPlaces()).toEqual([]);
    expect(["moved", "never"].map(readLastAutoPlace)).toEqual(["cloud", null]);
  });

  it.each([false, true])("sweeps rewritten rows even if sending fails (%s)", async (fails) => {
    insertMessage("moved", place("p1", "cloud"));
    fill("never", 3);
    older();
    expect(["moved", "never"].map(readLastAutoPlace)).toEqual([null, null]);
    const open = vi.fn(() => []);
    const broadcast = vi.fn(() => { if (fails) throw Error("offline"); });
    const host = {
      hasUnprojectedSealedRows, reprojectSealedRows, broadcast,
      store: { botByThread: (threadId: string) => ({ id: `bot-${threadId}`, threadId }) },
      wireBot: (bot: { id: string; threadId: string }) => ({ id: bot.id, lastAutoPlace: readLastAutoPlace(bot.threadId) }),
      waitingCardSkip: { waitingRowExpiryDeps: () => ({ openWaitingRows: () => [], open, days: () => 0 }), openWaitingRows: () => [] },
      sameBotOwner: () => true, pendingExpiryDeps: () => ({ localeFor: () => "en" }),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      createRunPendingApprovalExpirySweep(() => host).waitingRows();
      await vi.waitFor(() => expect(broadcast).toHaveBeenCalled());
      expect(open).toHaveBeenCalledTimes(2);
      expect(broadcast.mock.calls).toEqual([[{ kind: "bot", bot: { id: "bot-moved", lastAutoPlace: "cloud" } }]]);
    } finally { warn.mockRestore(); }
  });

  it("never gives a place older than a row still to rewrite, and trusts one that is newer", () => {
    insertMessage("t1", place("p1", "cloud"));
    fill("t1", 3);
    older();
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    db.exec("UPDATE messages SET json = json_set(json, '$.v', 4, '$.autoPlace', 1) WHERE id = 'p1'");
    db.close();
    expect(readLastAutoPlace("t1")).toBeNull();
    insertMessage("t1", place("p2", "browser"));
    expect(readLastAutoPlace("t1")).toBe("browser");
  });

  it("keeps the place when a plain store is sealed, and when it is opened again", () => {
    configureContentEncryption({ mode: "off", autoMigrate: false });
    insertMessage("t1", place("p1", "cloud"));
    fill("t1", 5);
    for (const mode of ["on", "off"] as const) {
      configureContentEncryption({ mode, autoMigrate: false });
      while (!runContentMigration(Infinity).done);
      restart();
      expect(decodedBy(() => readLastAutoPlace("t1"))).toEqual({ value: "cloud", decoded: 1 });
    }
  });
});
