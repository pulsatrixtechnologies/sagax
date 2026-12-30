// #11380: the last auto place of every thread is read for every bot snapshot,
// so its cost is bounded by rows decoded, never by the length of a transcript.
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { workspaceLineName } from "../../shared/workspace-line.ts";
import type { Message } from "../store.ts";
import {
  closeMessageDb, closeMessageSearch, configureContentEncryption, decodedRowCount, deleteMessage, insertMessage, readLastAutoPlace, updateMessage,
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
