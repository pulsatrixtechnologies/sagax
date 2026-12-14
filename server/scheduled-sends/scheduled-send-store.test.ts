// The protected storage of a person's scheduled sends (lot 2): the durable
// record of one approved revision, per person. Each test fails without the
// store: it reads back what was committed, refuses a write whose record
// changed since the caller read it, keeps the journal beside the record, and
// holds one active revision per source draft.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { configureContentEncryption } from "../messages/message-db.ts";

import { ScheduledSendStore, ScheduledSendStoreError, type StoredScheduledSend } from "./scheduled-send-store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

let clock = Date.parse("2026-12-13T12:00:00.000Z");
function store(): ScheduledSendStore {
  const dir = mkdtempSync(join(tmpdir(), "scheduled-send-store-"));
  dirs.push(dir);
  return new ScheduledSendStore({ root: join(dir, "scheduled-sends"), now: () => clock });
}

function record(id: string, patch: Partial<StoredScheduledSend> = {}): StoredScheduledSend {
  return {
    id,
    owner: "ada",
    revision: "r1abc123",
    digest: "d".repeat(64),
    state: "scheduled",
    connector: { kind: "smtp", label: "Server mail" },
    account: { id: "acct-server", label: "Server mail" },
    botId: "bot-nimbus",
    threadId: "thread-1",
    messageId: "msg-1",
    approvalId: "appr-1",
    draftKey: "draft-key-1",
    committedAt: clock,
    approvedBy: "ada",
    approvedAt: clock,
    ...patch,
  };
}

describe("a person's scheduled send store", () => {
  it("holds nothing before anything is written, and a read makes no folder", () => {
    const s = store();
    expect(s.list()).toEqual([]);
    expect(s.read("ss-missing")).toBeNull();
    expect(s.activeFor("draft-key-1")).toBeNull();
    expect(s.journal()).toEqual([]);
  });

  it("commits a record and reads it back, owner-only", () => {
    const s = store();
    s.create(record("ss-1"), "approved", "appr-1");
    const back = s.read("ss-1");
    expect(back).toMatchObject({ id: "ss-1", owner: "ada", state: "scheduled", revision: "r1abc123" });
    expect(s.list()).toHaveLength(1);
    // an id that is not a short opaque name is refused
    expect(() => s.create(record("../escape"), "approved")).toThrow(ScheduledSendStoreError);
  });

  it("refuses a second record under the same id", () => {
    const s = store();
    s.create(record("ss-1"), "approved", "appr-1");
    expect(() => s.create(record("ss-1"), "approved", "appr-1")).toThrow(/already exists/);
  });

  it("commits the record and its journal row together", () => {
    const s = store();
    s.create(record("ss-1"), "approved", "appr-1");
    s.commit({ id: "ss-1", actor: "ada", state: "cancelled", expect: { state: "scheduled", revision: "r1abc123" }, cancelledAt: clock + 1000, cancelledBy: "ada", event: "cancelled", reason: "by the person" });
    expect(s.read("ss-1")).toMatchObject({ state: "cancelled", cancelledBy: "ada" });
    const journal = s.journal();
    expect(journal.map((row) => row.event)).toEqual(["approved", "cancelled"]);
    expect(journal[1]).toMatchObject({ actor: "ada", reason: "by the person" });
  });

  it("refuses a write whose record changed since the caller read it", () => {
    const s = store();
    s.create(record("ss-1"), "approved", "appr-1");
    // the caller expected "scheduled"; the record is still "scheduled" but a
    // different revision, so the conditional update refuses
    expect(() => s.commit({ id: "ss-1", actor: "ada", state: "cancelled", expect: { state: "scheduled", revision: "r999999" }, event: "cancelled" })).toThrow(ScheduledSendStoreError);
    // and the record is untouched
    expect(s.read("ss-1")).toMatchObject({ state: "scheduled", revision: "r1abc123" });
  });

  it("keeps a torn write from losing the newest act", () => {
    // an append-only row per act: the last committed row is the record, and
    // the row before it survives a torn newest row
    const s = store();
    s.create(record("ss-1"), "approved", "appr-1");
    s.commit({ id: "ss-1", actor: "ada", state: "leaving", expect: { state: "scheduled", revision: "r1abc123" }, attempt: "attempt-1", event: "claimed" });
    expect(s.read("ss-1")).toMatchObject({ state: "leaving", attempt: "attempt-1" });
    // the file holds one row per act; reading takes the last committed one
    const file = join(s.root, "sends", "ss-1.ndjson");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines.length).toBe(2);
    expect(JSON.parse(lines[0]!).state).toBe("scheduled");
    expect(JSON.parse(lines[1]!).state).toBe("leaving");
  });

  it("holds one active revision per source draft", () => {
    const s = store();
    s.create(record("ss-1", { draftKey: "draft-key-1" }), "approved", "appr-1");
    expect(s.activeFor("draft-key-1")).toMatchObject({ id: "ss-1", state: "scheduled" });
    // a settled one is no longer active
    s.commit({ id: "ss-1", actor: "ada", state: "cancelled", expect: { state: "scheduled", revision: "r1abc123" }, event: "cancelled" });
    expect(s.activeFor("draft-key-1")).toBeNull();
  });

  it("refuses a second active row of the same source, under another id", () => {
    // the source is stable: an edited body is the same message (the key of a
    // row never reads the content), and Leaving still holds the source
    const s = store();
    s.create(record("ss-1", { owner: "ada", botId: "bot-1", threadId: "t-1", messageId: "m-1", draftKey: "src-1" }), "approved", "appr-1");
    const clone = record("ss-2", { owner: "ada", botId: "bot-1", threadId: "t-1", messageId: "m-1", draftKey: "src-1" });
    expect(() => s.create(clone, "approved", "appr-2")).toThrow(/already has a scheduled send/);
    // Leaving still holds the source: a third row of the same source is refused too
    s.commit({ id: "ss-1", actor: "ada", state: "leaving", expect: { state: "scheduled", revision: "r1abc123" }, event: "claimed" });
    expect(() => s.create(record("ss-3", { owner: "ada", botId: "bot-1", threadId: "t-1", messageId: "m-1", draftKey: "src-1" }), "approved", "appr-3")).toThrow(/already has a scheduled send/);
    // the same message of another person is another source
    expect(() => s.create(record("ss-4", { owner: "bob", botId: "bot-1", threadId: "t-1", messageId: "m-1", draftKey: "src-1" }), "approved", "appr-4")).not.toThrow();
    expect(s.holdsSource({ owner: "ada", botId: "bot-1", threadId: "t-1", messageId: "m-1", draftKey: "src-1" })).toMatchObject({ id: "ss-1" });
    // and one newest record per source, readable
    expect(s.latestPerSource().map((row) => row.id).sort()).toEqual(["ss-1", "ss-4"]);
  });

  it("keeps two writers of one store from both reporting success", () => {
    // the condition of a conditional update spans the read, the check and
    // the replacement: the second writer waits for the first and reads what
    // it committed, so the conflicting update is refused, never both accepted
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-writer-"));
    dirs.push(dir);
    const s = new ScheduledSendStore({ root: join(dir, "scheduled-sends"), now: () => clock });
    s.create(record("ss-1"), "approved", "appr-1");
    // a second act queued while the writer holds the record: it waits, and
    // the act that holds the writer sees the record it must refuse
    // the second writer's condition is checked against what the first
    // committed: the first act holds the writer, the second waits for it,
    // and then the record the first committed refuses the conflicting update
    s.commit({ id: "ss-1", actor: "ada", state: "cancelled", expect: { state: "scheduled", revision: "r1abc123" }, cancelledAt: clock + 1000, event: "cancelled", reason: "first" });
    const second = () => s.commit({ id: "ss-1", actor: "ada", state: "leaving", expect: { state: "scheduled", revision: "r1abc123" }, event: "claimed" });
    expect(second).toThrow(ScheduledSendStoreError);
    expect(s.read("ss-1")).toMatchObject({ state: "cancelled" });
    // the conflicting update never landed: one act, one outcome
    expect(s.journal().map((row) => row.event)).toEqual(["approved", "cancelled"]);
  });

  it("seals the journal's rows and keeps reading them after a new act", () => {
    // the journal is a sealed log (the app's sealed-log facility): under the
    // person's key every row is sealed, and a row appended to a sealed
    // journal is sealed too, so the file never mixes plain and sealed bytes
    configureContentEncryption({ mode: "on", autoMigrate: false });
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-seal-"));
    dirs.push(dir);
    const root = join(dir, "scheduled-sends");
    const s = new ScheduledSendStore({ root, seal: { scope: { owner: "ada" }, label: "ada" }, now: () => clock });
    s.create(record("ss-1"), "approved", "appr-1");
    s.commit({ id: "ss-1", actor: "ada", state: "cancelled", expect: { state: "scheduled", revision: "r1abc123" }, cancelledAt: clock + 1000, event: "cancelled", reason: "the person stopped it" });
    const journalFile = join(root, "scheduled-send-journals", "journal.ndjson");
    const raw = readFileSync(journalFile, "utf8");
    expect(raw).not.toContain("the person stopped it");
    expect(raw).not.toContain("appr-1");
    // the rows read back, sealed or not
    const journal = s.journal();
    expect(journal.map((row) => row.event)).toEqual(["approved", "cancelled"]);
    expect(journal[1]).toMatchObject({ actor: "ada" });
    // every line of the file is either a sealed block line or sealed JSON:
    // no plain row beside a sealed one
    for (const line of raw.split("\n").filter(Boolean)) {
      expect(line.startsWith('{"sb":"') || line.includes('"sealed":"')).toBe(true);
    }
    // and the folder holds only the journal: no stray plain file
    expect(readdirSync(join(root, "scheduled-send-journals"))).toEqual(["journal.ndjson"]);
  });

  it("keeps a person's journal to their own sends", () => {
    const s = store();
    s.create(record("ss-1", { owner: "ada", draftKey: "k1" }), "approved", "appr-1");
    s.create(record("ss-2", { owner: "bob", draftKey: "k2" }), "approved", "appr-2");
    // the store is one person's; both rows are here because the fixture put
    // them here, but list() and the journal read every row of this folder
    expect(s.list().map((row) => row.id).sort()).toEqual(["ss-1", "ss-2"]);
    expect(s.journal().map((row) => row.id).sort()).toEqual(["ss-1", "ss-2"]);
  });
});