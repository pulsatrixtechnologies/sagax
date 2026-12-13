// A turn reads the person's records and says so, including a name too short
// for the older recall query. A confidential thread gets none of them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addFact, emptyRecord, serializeRecord } from "../person-memory/record-format.ts";
import { PersonRecords } from "../person-memory/record-store.ts";
import { takeTurnLean } from "../person-memory/turn-lean.ts";
import { RECALL_CLOSE, RECALL_OPEN } from "../recall/recall.ts";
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

function hostFor(records: PersonRecords | null, confidential = false) {
  return {
    cfg: {},
    autoRecallEnabled: () => true,
    semanticRecallEnabled: () => false,
    privateRecallFilter: () => null,
    autoRecallLogLine: () => "recall",
    recordMastery: () => undefined,
    achievementThreadPerson: () => "",
    memoryDate: () => "2026-12-13",
    personRecordsForBot: () => records,
    store: {
      groups: [],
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
});
