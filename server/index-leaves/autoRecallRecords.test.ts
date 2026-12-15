// A turn reads the person's records and says so, including a name too short
// for the older recall query. A confidential thread gets none of them, and a
// room gets only what was said in that room.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addFact, emptyRecord, serializeRecord } from "../person-memory/record-format.ts";
import { PersonRecords } from "../person-memory/record-store.ts";
import { takeTurnLean } from "../person-memory/turn-lean.ts";
import { registerTurnRecords } from "../person-memory/turn-records.ts";
import { RECALL_CLOSE, RECALL_OPEN } from "../recall/recall.ts";
import { handleMemoryRecord } from "../routes/internal-memory-records.ts";
import { createAutoRecallPrompt } from "./autoRecallPrompt.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function store(): PersonRecords {
  const dir = mkdtempSync(join(tmpdir(), "record-lean-"));
  dirs.push(dir);
  const records = new PersonRecords({ root: join(dir, "memory") });
  const person = emptyRecord("person", "Ada Example");
  person.header.aliases = ["Ada"];
  addFact(person, { date: "2026-12-02", source: "email", text: "Approves purchases up to 5,000", from: { source: "mail" } });
  records.save("people/ada-example", serializeRecord(person), { actor: "person", via: "ui" });
  return records;
}

/** The threads that are a room's, by thread id. */
const ROOM_THREADS: Record<string, { id: string }> = { "t-room-1": { id: "r-1" }, "t-room-2": { id: "r-2" } };

function hostFor(records: PersonRecords | null, confidential = false, opened?: Array<[string, string]>) {
  return {
    cfg: {},
    autoRecallEnabled: () => true,
    semanticRecallEnabled: () => false,
    privateRecallFilter: () => null,
    autoRecallLogLine: () => "recall",
    recordMastery: () => undefined,
    achievementThreadPerson: () => "",
    memoryDate: () => "2026-12-13",
    personRecordsForBot: (of: { id: string }, threadId: string) => { opened?.push([of.id, threadId]); return records; },
    store: {
      groups: [],
      groupByThread: (threadId: string) => ROOM_THREADS[threadId] ?? null,
      taskByThread: () => null,
      noteCarriedThreads: () => undefined,
      isConfidentialThread: () => confidential,
    },
  };
}

const bot = { id: "bot-1", name: "Ledger", threadId: "t-main", memoryEnabled: true, tasks: [] };

describe("a turn leans on the person's records", () => {
  it("a short name still places the record in front of the message, and the turn keeps it", () => {
    const text = createAutoRecallPrompt(() => hostFor(store()))(bot, "t-short", "ada", { conversations: false, userName: "Sam" });
    expect(text.startsWith(RECALL_OPEN)).toBe(true);
    expect(text.endsWith(RECALL_CLOSE)).toBe(true);
    expect(text).toContain("Ada Example");
    expect(text).toContain("Approves purchases up to 5,000");
    expect(takeTurnLean("t-short")?.map((entry) => entry.id)).toEqual(["people/ada-example"]);
  });

  it("a confidential thread gets nothing from the records", () => {
    const text = createAutoRecallPrompt(() => hostFor(store(), true))(bot, "t-quiet", "ada", { conversations: false, userName: "Sam" });
    expect(text).not.toContain("Approves purchases");
    expect(takeTurnLean("t-quiet")).toBeNull();
  });

  it("the store this turn was given is the only one it reads", () => {
    const dir = mkdtempSync(join(tmpdir(), "record-lean-"));
    dirs.push(dir);
    const empty = new PersonRecords({ root: join(dir, "empty") });
    const quiet = createAutoRecallPrompt(() => hostFor(empty))(bot, "t-empty", "ada", { conversations: false, userName: "Sam" });
    expect(quiet).not.toContain("Ada Example");
    const text = createAutoRecallPrompt(() => hostFor(store()))(bot, "t-mine", "ada", { conversations: false, userName: "Sam" });
    expect(text).toContain("Ada Example");
  });

  const say = (records: PersonRecords, text: string, roomId?: string) => handleMemoryRecord({
    action: "add", records, confidential: false, memoryEnabled: true, threadId: roomId ? "t-room-1" : "t-own", botId: bot.id,
    body: { id: "people/ada-example", text, date: "2026-12-13" }, ...(roomId ? { roomId } : {}),
  });
  const recall = (records: PersonRecords, threadId: string, roomId?: string) => createAutoRecallPrompt(() => hostFor(records))(bot, threadId, "ada", {
    conversations: false, userName: "Sam", ...(roomId ? { audience: { kind: "room", id: roomId } } : {}),
  });

  it("a fact said in a direct conversation is not in a room's block, and is still in its person's", () => {
    const records = store();
    expect(say(records, "Is leaving the company in March").status).toBe(200);
    const inRoom = recall(records, "t-room-1", "r-1");
    expect(inRoom).not.toContain("Is leaving the company in March");
    // the fact the store was seeded with has no mark: it is its person's own too
    expect(inRoom).not.toContain("Approves purchases up to 5,000");
    expect(takeTurnLean("t-room-1")).toBeNull();
    const own = recall(records, "t-own");
    expect(own).toContain("Is leaving the company in March");
    expect(own).toContain("Approves purchases up to 5,000");
    expect(takeTurnLean("t-own")?.map((entry) => entry.id)).toEqual(["people/ada-example"]);
  });

  it("a fact said in a room is in that room's block only", () => {
    const records = store();
    expect(say(records, "Chairs the Tuesday review", "r-1").status).toBe(200);
    expect(recall(records, "t-room-1", "r-1")).toContain("Chairs the Tuesday review");
    expect(recall(records, "t-room-2", "r-2")).not.toContain("Chairs the Tuesday review");
    for (const threadId of ["t-room-1", "t-room-2"]) takeTurnLean(threadId);
  });

  it("a turn in a room's thread reads as that room even when no audience was passed", () => {
    const records = store();
    say(records, "Is leaving the company in March");
    say(records, "Chairs the Tuesday review", "r-1");
    const text = recall(records, "t-room-1");
    expect(text).toContain("Chairs the Tuesday review");
    expect(text).not.toContain("Is leaving the company in March");
    expect(recall(records, "t-room-2")).not.toContain("Ada Example");
    for (const threadId of ["t-room-1", "t-room-2"]) takeTurnLean(threadId);
  });

  it("the person's own record is placed for the bot and never a chip, except on another member's turn in a room", () => {
    const records = store();
    const me = emptyRecord("me", "Ada Example");
    me.header.links = ["people/ada-example"];
    records.save("people/me", serializeRecord(me), { actor: "person", via: "ui" });
    const text = recall(records, "t-own-self");
    expect(text).toContain("Approves purchases up to 5,000");
    expect(takeTurnLean("t-own-self")).toBeNull();
    say(records, "Leads the Monday review", "r-1");
    try {
      registerTurnRecords(() => records, (_botId, threadId) => threadId !== "t-room-1");
      expect(recall(records, "t-room-1", "r-1")).toContain("Leads the Monday review");
      expect(takeTurnLean("t-room-1")?.map((entry) => entry.id)).toEqual(["people/ada-example"]);
      registerTurnRecords(() => records, () => true);
      expect(recall(records, "t-room-1", "r-1")).toContain("Leads the Monday review");
      expect(takeTurnLean("t-room-1")).toBeNull();
    } finally {
      registerTurnRecords(() => null);
    }
  });

  it("opens the records for this turn's conversation, so the wiring can refuse another person's", () => {
    const opened: Array<[string, string]> = [];
    createAutoRecallPrompt(() => hostFor(store(), false, opened))(bot, "t-theirs", "ada", { conversations: false, userName: "Sam" });
    expect(opened).toEqual([["bot-1", "t-theirs"]]);
    takeTurnLean("t-theirs");
  });
});

// The reader above asks the host for personRecordsForBot and takes a host
// without it as "no records" (the optional call). A lot once deleted that
// binding from the server root while moving other wiring: every test here
// still passed on its own fake host, and no turn opened the person's records
// any more. The server root runs unchecked by the compiler, so its three
// lines are pinned here, beside the code that reads them.
describe("the server root gives a turn the person's records", () => {
  const root = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const reader = readFileSync(new URL("./autoRecallPrompt.ts", import.meta.url), "utf8");

  it("binds on the leaf host, under the name the turn reads, what wirePersonMemoryRecords returns", () => {
    expect(reader).toContain("host.personRecordsForBot?.(bot, threadId)");
    expect(root).toMatch(/^let personRecordsForBot: ReturnType<typeof wirePersonMemoryRecords> \| undefined;$/m);
    expect(root).toMatch(/^  get personRecordsForBot\(\) \{ return personRecordsForBot; \},$/m);
    expect(root).toMatch(/^personRecordsForBot = wirePersonMemoryRecords\(getLeafHost, libraryThreadFiles, /m);
    // one wiring: a second call would list the records routes twice
    expect(root.match(/wirePersonMemoryRecords\(getLeafHost/g)).toHaveLength(1);
  });
});
