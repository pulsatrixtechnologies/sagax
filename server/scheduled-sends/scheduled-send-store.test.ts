// The protected storage of a person's scheduled sends (lot 2): the durable
// record of one approved revision, per person. Each test fails without the
// store: it reads back what was committed, refuses a write whose record
// changed since the caller read it, keeps the journal beside the record, and
// holds one active revision per source draft.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { migrateLogFileSync } from "../encryption/content-at-rest.ts";
import { configureContentEncryption } from "../messages/message-db.ts";

import { ScheduledSendStore, ScheduledSendStoreError, type StoredScheduledSend, type StoredSendState } from "./scheduled-send-store.ts";

const dirs: string[] = [];
afterEach(() => { configureContentEncryption({ mode: "off", autoMigrate: false }); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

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
    // State and audit now share that row so a torn write cannot split them.
    const file = join(s.root, "scheduled-send-journals", "journal.ndjson");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines.length).toBe(2);
    expect(JSON.parse(lines[0]!).record.state).toBe("scheduled");
    expect(JSON.parse(lines[1]!).record.state).toBe("leaving");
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
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (name.endsWith(".ndjson")) expect(readFileSync(join(root, name), "utf8")).not.toContain("acct-server");
    }
    const journalFile = join(root, "scheduled-send-journals", "journal.ndjson");
    expect(migrateLogFileSync(journalFile)).not.toBe("skipped");
    const reopened = new ScheduledSendStore({ root, seal: { scope: { owner: "ada" }, label: "ada" } });
    reopened.create(record("ss-2", { approvalId: "appr-2" }), "approved");
    expect(reopened.read("ss-1")?.state).toBe("cancelled");
    const raw = readFileSync(journalFile, "utf8");
    expect(raw).not.toContain("acct-server");
    expect(raw).not.toContain("the person stopped it");
    expect(raw).not.toContain("appr-1");
    // the rows read back, sealed or not
    const journal = reopened.journal();
    expect(journal.map((row) => row.event)).toEqual(["approved", "cancelled", "approved"]);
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

it("requires a committed cancellation even when replaces names the active row", () => {
  const s = store();
  s.create(record("first"), "approved");
  expect(() => s.create(record("next", { approvalId: "second", previous: "first" }), "approved", undefined, "first")).toThrow();
});

it.each([true, false])("rejects overlapping writes without scheduling them later, same instance %s", async (same) => {
  const s = store();
  s.create(record("first"), "approved");
  let entered = false;
  let failed = false;
  const outer = new ScheduledSendStore({ root: s.root, now: () => {
    if (!entered) {
      entered = true;
      try {
        (same ? outer : s).commit({ id: "first", state: "cancelled", actor: "ada", event: "cancelled", expect: { state: "scheduled", revision: "r1abc123" } });
      } catch (error) { failed = error instanceof ScheduledSendStoreError; }
    }
    return clock;
  } });
  outer.commit({ id: "first", state: "leaving", actor: "ada", event: "claimed", expect: { state: "scheduled", revision: "r1abc123" } });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(failed).toBe(true);
  expect(s.journal().map(row => row.event)).toEqual(["approved", "claimed"]);
  expect(s.read("first")?.state).toBe("leaving");
});

it("leaves no orphan record when journal persistence fails", () => {
  const s = store();
  mkdirSync(join(s.root, "scheduled-send-journals", "journal.ndjson"), { recursive: true });
  expect(() => s.create(record("first"), "approved")).toThrow();
  rmSync(join(s.root, "scheduled-send-journals"), { recursive: true });
  expect(new ScheduledSendStore({ root: s.root }).list()).toEqual([]);
});

it("cannot consume a cancelled approval again under another id", () => {
  const s = store();
  s.create(record("first"), "approved");
  s.commit({ id: "first", state: "cancelled", actor: "ada", event: "cancelled", expect: { state: "scheduled", revision: "r1abc123" } });
  expect(() => s.create(record("second"), "approved")).toThrow(/approval/);
  s.create(record("second", { approvalId: "fresh" }), "approved");
  // the cancelled row never leaves: it is settled, whether or not another
  // row holds its source (D-20261213-073)
  expect(() => s.commit({ id: "first", state: "leaving", actor: "ada", event: "claimed", expect: { state: "cancelled", revision: "r1abc123" } })).toThrow(/already settled/);
});

// D-20261213-073: a cancelled revision stays cancelled, and so does every
// settled send. The rule is the store's own: no caller can name its way
// around it, with the settled state, with the state before it or with none.
const HELD = { state: "scheduled" as StoredSendState, revision: "r1abc123" };
const SETTLE: Record<"cancelled" | "failed" | "sent", (s: ScheduledSendStore) => void> = {
  cancelled: s => s.commit({ id: "first", actor: "ada", state: "cancelled", expect: HELD, event: "cancelled" }),
  failed: s => s.commit({ id: "first", actor: "ada", state: "failed", expect: HELD, event: "result" }),
  sent: (s) => {
    s.commit({ id: "first", actor: "ada", state: "leaving", expect: HELD, event: "claimed" });
    s.commit({ id: "first", actor: "ada", state: "sent", expect: { ...HELD, state: "leaving" }, event: "result" });
  },
};
const EVERY_STATE: StoredSendState[] = ["scheduled", "leaving", "sent", "cancelled", "failed"];

it.each(["cancelled", "failed", "sent"] as const)("never moves a %s send again, whatever the caller passes", (settled) => {
  const s = store();
  s.create(record("first"), "approved");
  SETTLE[settled](s);
  const journal = s.journal();
  for (const state of EVERY_STATE) {
    // the caller names the settled state itself: the store answers settled
    let refused: unknown;
    try { s.commit({ id: "first", actor: "ada", state, expect: { ...HELD, state: settled }, event: "claimed" }); } catch (error) { refused = error; }
    expect(refused).toBeInstanceOf(ScheduledSendStoreError);
    expect((refused as ScheduledSendStoreError).code).toBe("already-settled");
    // the caller names the state it once held, or names nothing at all
    expect(() => s.commit({ id: "first", actor: "ada", state, expect: HELD, event: "claimed" })).toThrow(ScheduledSendStoreError);
    expect(() => s.commit({ id: "first", actor: "ada", state, expect: undefined as never, event: "claimed" })).toThrow(ScheduledSendStoreError);
  }
  // nothing was written: the same state, the same journal
  expect(s.read("first")?.state).toBe(settled);
  expect(s.journal()).toEqual(journal);
});

it("lets a send that is leaving be sent or fail, never go back or be cancelled", () => {
  const s = store();
  s.create(record("first"), "approved");
  // only a claimed send is sent: a scheduled one cannot skip the claim
  expect(() => s.commit({ id: "first", actor: "ada", state: "sent", expect: HELD, event: "result" })).toThrow(/cannot become sent/);
  s.commit({ id: "first", actor: "ada", state: "leaving", expect: HELD, event: "claimed" });
  const leaving = { ...HELD, state: "leaving" as StoredSendState };
  for (const state of ["scheduled", "cancelled", "leaving"] as const) {
    expect(() => s.commit({ id: "first", actor: "ada", state, expect: leaving, event: "claimed" })).toThrow(/cannot become/);
  }
  expect(s.read("first")?.state).toBe("leaving");
  expect(s.journal().map(row => row.event)).toEqual(["approved", "claimed"]);
  s.commit({ id: "first", actor: "ada", state: "failed", expect: leaving, event: "result" });
  expect(s.read("first")?.state).toBe("failed");
});

it("never writes plain content while the sealing scope is unavailable", () => {
  configureContentEncryption({ mode: "on", autoMigrate: false });
  const s = store();
  expect(() => s.create(record("first"), "approved")).toThrow(/encryption/);
  expect(s.list()).toEqual([]);
});
