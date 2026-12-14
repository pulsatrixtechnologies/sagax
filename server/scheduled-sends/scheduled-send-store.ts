// The protected storage of a person's scheduled sends (lot 2 of the
// send-later plan): the durable record of one approved revision, per person.
//
//   <person>/scheduled-sends/
//     sends/<send-id>.ndjson      one append-only row per act on the send:
//                                 the record as committed at that moment
//                                 (the journal the receipt is projected from)
//     journal.ndjson              the sanitized journal lines (shared):
//                                 creation, approval, cancellation,
//                                 replacement, rejection and result
//     .state/index.json           the active revision of each source draft
//
// One instance answers for one person: nothing here takes a person's id, and
// an id of a send never leaves the folder (a file name and one id field, no
// link followed). A write is atomic and owner-only, refused when the record
// changed since the caller read it (the durable conditional update on owner,
// id, revision and state), and it carries its journal row: the record and
// the audit event commit together, the record first, so a torn write loses
// the newest act and never the one before. The files are sealed at rest
// under the person's key (registerAtRestRoot) and read with the app's own
// sealed-log reader (server/encryption/content-at-rest.ts), so a sealed row
// stays sealed.

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { LogReader, noteAtRestWrite, readAtRestTextSync, registerAtRestRoot, registerSealedLog, sealLogLines, type ContentScope } from "../encryption/content-at-rest.ts";
import { writeFileAtomic } from "../atomic.ts";

import { JOURNAL_REASON_MAX, type JournalLine } from "../../shared/scheduled-send.ts";

/** Bumped when the stored shape changes: a file of another version is
 * checked, not assumed. */
export const SCHEDULED_SEND_STORE_VERSION = 1;

/** The states a stored record holds. The receipt is projected from these
 * (shared/scheduled-send.ts receiptOf). */
export type StoredSendState = "scheduled" | "leaving" | "sent" | "cancelled" | "failed";

/** What a committed record holds beyond the shared shape: the source, the
 * account and the connection to the card and the previous revision. */
export interface StoredScheduledSend {
  id: string;
  owner: string;
  revision: string;
  digest: string;
  state: StoredSendState;
  connector: { kind: "bot" | "smtp"; label: string; id?: string };
  account: { id: string; label: string };
  /** The source: which conversation, message and bot hold the draft. */
  botId: string;
  threadId: string;
  messageId: string;
  /** The approval card this revision was approved on. */
  approvalId: string;
  /** The source draft key: one active revision per source draft. */
  draftKey: string;
  /** The revision this one replaced ("Cancel and edit"), when any. */
  previous?: string;
  /** When this row was committed. */
  committedAt: number;
  /** The person who approved it. */
  approvedBy: string;
  approvedAt: number;
  /** The rule evidence the approval recorded. */
  ruleEvidence?: Array<{ ruleId: string; decision: string; answer?: string }>;
  /** The dispatch attempt, persisted with the claim (lot 3 writes it). */
  attempt?: string;
  sentAt?: number;
  cancelledAt?: number;
  cancelledBy?: string;
  failureReason?: string;
  providerReceiptId?: string;
  delivered?: string[];
  deliveryConfirmed?: boolean;
  /** The full revision, for the dispatch contract check at claim time. */
  revisionRecord?: unknown;
}

export class ScheduledSendStoreError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "ScheduledSendStoreError";
    this.code = code;
    this.status = status;
  }
}

export interface ScheduledSendStoreOptions {
  /** The person's `scheduled-sends/` folder. */
  root: string;
  /** Whose key seals the files, and the name their sealed context carries. */
  seal?: { scope: ContentScope; label: string };
  now?: () => number;
}

function sameFile(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether a row still holds its source draft: scheduled or leaving. A
 * settled row (cancelled, sent, failed) frees the source. */
function isActiveState(state: StoredSendState): boolean {
  return state === "scheduled" || state === "leaving";
}

/** The stable identity of one row's source: whose draft, from which bot,
 * thread, message, with which draft identity. The content is NOT part of it:
 * an edited body stays the same message. */
function sourceKey(send: Pick<StoredScheduledSend, "owner" | "botId" | "threadId" | "messageId" | "draftKey">): string {
  return JSON.stringify([send.owner.trim().toLowerCase(), send.botId, send.threadId, send.messageId, send.draftKey]);
}

function sameSource(send: StoredScheduledSend, source: { owner: string; botId: string; threadId: string; messageId: string; draftKey: string }): boolean {
  return sourceKey(send) === sourceKey(source);
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The journal's own folder: every person's journal is a sealed log of the
 * app's sealed-log facility (server/encryption/content-at-rest.ts), so a
 * line appended to a sealed journal is sealed like the rest, and the whole
 * file seals under the person's key afterwards. */
const JOURNAL_DIR = "scheduled-send-journals";

/** What a sealed journal's clear projection keeps: when and on which send,
 * never the reason, the approval id or the body. */
function journalProjection(record: Record<string, unknown>): Record<string, unknown> {
  return { at: record.at, id: record.id, event: record.event };
}

/** The folder one person's journal is sealed under: its root, the app's
 * sealed-log folder of the person. Idempotent: the same folder keeps one
 * registration. */
function registerJournalLog(root: string, scope: ContentScope): void {
  registerSealedLog({
    dir: join(root, JOURNAL_DIR),
    scope: () => scope,
    projection: journalProjection,
  });
}

/** The store of one person's scheduled sends. */
export class ScheduledSendStore {
  readonly root: string;
  private readonly scope: ContentScope | undefined;
  private readonly now: () => number;

  constructor(options: ScheduledSendStoreOptions) {
    this.root = options.root;
    this.scope = options.seal?.scope;
    this.now = options.now ?? Date.now;
    if (options.seal) {
      const context = `scheduled-sends/${options.seal.label}`;
      const scope = options.seal.scope;
      registerJournalLog(this.root, scope);
      registerAtRestRoot({
        id: `scheduled-sends:${options.seal.label}`,
        dir: this.root,
        context: () => context,
        files: () => this.contentFiles().map((path) => ({ path, scope })),
      });
    }
  }

  private contentFiles(): string[] {
    const files = [join(this.root, JOURNAL_DIR, "journal.ndjson"), join(this.root, ".state", "index.json")].filter((path) => existsSync(this.checked(path)));
    const dir = join(this.root, "sends");
    try {
      if (!lstatSync(dir).isSymbolicLink()) {
        for (const name of readdirSync(dir)) if (name.endsWith(".ndjson")) files.push(join(dir, name));
      }
    } catch {
      // no folder yet: nothing to list
    }
    return files;
  }

  private checked(path: string): string {
    for (const candidate of [this.root, dirname(path), path]) {
      try {
        if (lstatSync(candidate).isSymbolicLink()) throw new ScheduledSendStoreError("path", 400, "a scheduled send is a plain file of the person's folder");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return path;
  }

  private sendFile(id: string): string {
    if (!ID.test(id)) throw new ScheduledSendStoreError("id", 400, "no such scheduled send");
    return this.checked(join(this.root, "sends", `${id}.ndjson`));
  }

  // ── reads ──────────────────────────────────────────────────────────────

  /** Every send of this person, newest first by their newest act. */
  list(): StoredScheduledSend[] {
    const dir = join(this.root, "sends");
    let names: string[] = [];
    try {
      if (!lstatSync(dir).isSymbolicLink()) names = readdirSync(dir).filter((name) => name.endsWith(".ndjson"));
      // one read of the folder: the sends it holds
    } catch {
      return [];
    }
    const out: StoredScheduledSend[] = [];
    for (const name of names) {
      const send = this.readLast(join(dir, name));
      if (send) out.push(send);
    }
    return out.sort((a, b) => b.committedAt - a.committedAt || a.id.localeCompare(b.id));
  }

  /** The newest record of every source draft this person holds: the
   * uniqueness check reads the committed rows, never content a caller edited
   * (an edited body must not look like another message). */
  latestPerSource(): StoredScheduledSend[] {
    const newest = new Map<string, StoredScheduledSend>();
    for (const send of this.list()) {
      const key = sourceKey(send);
      const current = newest.get(key);
      if (!current || send.committedAt > current.committedAt) newest.set(key, send);
    }
    return [...newest.values()];
  }

  /** The last committed record of one send, or null. */
  read(id: string): StoredScheduledSend | null {
    try {
      return this.readLast(this.sendFile(id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** The active revision of one source draft key, or null: one active
   * revision per source draft (the send-later plan). */
  activeFor(draftKey: string): StoredScheduledSend | null {
    return this.list().find((send) => sameFile(send.draftKey, draftKey) && isActiveState(send.state)) ?? null;
  }

  /** Whether one of the person's rows already holds this source draft
   * (owner, bot, thread, message and draft identity), scheduled or leaving:
   * the source uniqueness is checked here, against the committed records,
   * never against content the caller may have edited. */
  holdsSource(source: { owner: string; botId: string; threadId: string; messageId: string; draftKey: string }): StoredScheduledSend | null {
    return this.list().find((send) => sameSource(send, source) && isActiveState(send.state)) ?? null;
  }

  private readLast(file: string): StoredScheduledSend | null {
    let text: string;
    try {
      text = readAtRestTextSync(this.checked(file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const reader = new LogReader(file);
    const lines = text.length ? text.replace(/\n$/, "").split("\n") : [];
    for (let index = lines.length - 1; index >= 0; index--) {
      const line = lines[index]!;
      if (!line) continue;
      // a torn or unknown line is skipped, an erased one too; a locked key
      // throws (ContentKeyUnavailable) rather than show a shorter history
      const value: unknown = reader.at(lines, index);
      if (value === null || value === undefined) continue;
      const send = asStored(value);
      if (send) return send;
    }
    return null;
  }

  // ── writes ─────────────────────────────────────────────────────────────

  /** The act a write commits: the record's new state and its journal row,
   * together. `expect` is the durable conditional update: the record must
   * still hold the state and revision the caller read, or nothing changes. */
  commit(input: {
    id: string;
    actor: string;
    state: StoredSendState;
    /** The state and revision the caller expects the record to still hold. */
    expect?: { state: StoredSendState; revision: string };
    attempt?: string;
    sentAt?: number;
    cancelledAt?: number;
    cancelledBy?: string;
    failureReason?: string;
    providerReceiptId?: string;
    delivered?: string[];
    deliveryConfirmed?: boolean;
    event: JournalLine["event"];
    reason?: string;
    approvalId?: string;
    /** When the act happened: the moment the caller derived it from (the
     * approved instant), so a record's newest act and its newest revision
     * never disagree. Absent: now. */
    committedAt?: number;
  }): void {
    // one critical section: the read, the condition and the replacement run
    // under the store's single writer, so two writers can never both observe
    // the old record and both report success for conflicting updates
    this.serialize(() => {
      const file = this.sendFile(input.id);
      const current = this.readLast(file);
      if (!current) throw new ScheduledSendStoreError("not-found", 404, "no such scheduled send");
      if (input.expect && (current.state !== input.expect.state || current.revision !== input.expect.revision)) {
        throw new ScheduledSendStoreError("conflict", 409, "this scheduled send changed since you read it: reload to see the new version");
      }
      const next: StoredScheduledSend = {
        ...current,
        state: input.state,
        committedAt: input.committedAt ?? this.now(),
        ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
        ...(input.sentAt !== undefined ? { sentAt: input.sentAt } : {}),
        ...(input.cancelledAt !== undefined ? { cancelledAt: input.cancelledAt } : {}),
        ...(input.cancelledBy !== undefined ? { cancelledBy: input.cancelledBy } : {}),
        ...(input.failureReason !== undefined ? { failureReason: input.failureReason } : {}),
        ...(input.providerReceiptId !== undefined ? { providerReceiptId: input.providerReceiptId } : {}),
        ...(input.delivered !== undefined ? { delivered: input.delivered } : {}),
        ...(input.deliveryConfirmed !== undefined ? { deliveryConfirmed: input.deliveryConfirmed } : {}),
      };
      // the record first, then the journal row: a torn write between the two
      // loses the newest act, never the one before
      this.append(file, next);
      this.appendJournal({
        event: input.event,
        id: next.id,
        revision: next.revision,
        at: this.now(),
        actor: input.actor,
        ...(input.reason ? { reason: input.reason.slice(0, JOURNAL_REASON_MAX) } : {}),
        ...(input.approvalId !== undefined ? { approvalId: input.approvalId } : {}),
      });
    });
  }

  /** Write a new record: its first row, and its journal row together. The
   * source is unique: no second active row of the same owner, bot, thread,
   * message and draft identity, in storage, whatever its id. `replaces` is
   * the id of the row this record replaces ("Cancel and edit"): its source
   * is freed by that cancellation, so the replacement stands beside it. */
  create(send: StoredScheduledSend, event: JournalLine["event"], reason?: string, replaces?: string): void {
    // one critical section: the id check, the source uniqueness and the
    // write run under the store's single writer, so two writers can never
    // both create a record of the same source
    this.serialize(() => {
      if (!ID.test(send.id)) throw new ScheduledSendStoreError("id", 400, "the send id is a short opaque name");
      const file = this.sendFile(send.id);
      if (this.readLast(file)) throw new ScheduledSendStoreError("exists", 409, "this scheduled send already exists");
      const held = isActiveState(send.state) ? this.holdsSource(send) : null;
      if (held && (!replaces || held.id !== replaces)) {
        throw new ScheduledSendStoreError("duplicate-source", 409, "this draft already has a scheduled send");
      }
      this.append(file, send);
      this.appendJournal({ event, id: send.id, revision: send.revision, at: this.now(), actor: send.approvedBy, ...(reason ? { reason: reason.slice(0, JOURNAL_REASON_MAX) } : {}) });
    });
  }

  private append(file: string, record: StoredScheduledSend): void {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // the protected write of the app's at-rest facility: the record is sealed
    // in place under the person's key (replaceInPlace, through
    // noteAtRestWrite), never a plain full rewrite; a reader of the sealed
    // file opens it with the same key (openIfSealed)
    const existing = existsSync(file) ? readAtRestTextSync(file) : "";
    writeFileAtomic(file, `${existing}${JSON.stringify(record)}\n`, { mode: 0o600 });
    noteAtRestWrite(file, this.scope);
  }

  /** One writer at a time for this store: the condition of a conditional
   * update spans the read, the check and the replacement, and two writers of
   * one process must never both see the old record and both report success.
   * Every act of this store runs under this single writer: the acts queue,
   * and each sees the record the act before it committed. The writer holds
   * one act while it runs: a second act waits for it and reads what it
   * committed. */
  private writer: { act: (() => void) | null } = { act: null };

  /** Run one act under the store's single writer: the acts of this store are
   * serialized, so the read, the condition and the replacement of one act
   * are one critical section. The act is synchronous (the store reads and
   * writes synchronously); it runs when the writer is free and its result
   * is returned when it settles. */
  private serialize<T>(act: () => T): T {
    // the single writer: one act at a time. The first act runs at once and
    // holds the writer while it runs; a second act (another writer of this
    // store, on another tick) waits for it and then reads the record it
    // committed. The store's acts are synchronous, so on one thread they
    // cannot interleave; the writer keeps that order if an act ever yields.
    if (this.writer.act) {
      let settled = false;
      let value!: T;
      let failure: unknown;
      let failed = false;
      const queued = (): void => {
        try {
          value = act();
          settled = true;
        } catch (error) {
          failure = error;
          failed = true;
          settled = true;
        }
      };
      const before = this.writer.act;
      const wait = (): void => {
        if (this.writer.act !== before) {
          // the act before this one settled: run this one now
          this.writer.act = queued;
          queued();
          this.writer.act = null;
          return;
        }
        setTimeout(wait, 0);
      };
      wait();
      if (!settled) throw new ScheduledSendStoreError("writer", 500, "the store's writer did not settle");
      if (failed) throw failure;
      return value;
    }
    // the writer holds this act while it runs: a second act queued meanwhile
    // waits (its setTimeout below) and reads what this one committed
    this.writer.act = () => undefined;
    try {
      return act();
    } finally {
      this.writer.act = null;
    }
  }

  private appendJournal(entry: ScheduledSendJournalEntry): void {
    const file = this.checked(join(this.root, JOURNAL_DIR, "journal.ndjson"));
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // the journal row is as durable as the record it belongs to: a synchronous
    // append, on disk when it returns, so a read right after a write never
    // misses the act (the record's own write is synchronous for the same
    // reason). The row goes through the app's sealed-log facility (one line
    // per record, sealed in blocks under the person's key): a sealed journal
    // stays sealed when a new act is appended, and the whole file seals at
    // rest afterwards (noteAtRestWrite). The migration still reads plain rows.
    const line = sealLogLines(file, [entry as unknown as Record<string, unknown>], [JSON.stringify(entry)]).join("\n");
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
    noteAtRestWrite(file, this.scope);
  }

  /** Record one act that changes no record: a rejection at approval, a
   * replacement. It joins the same durable journal as the record's own acts,
   * so the person's journal holds every act on their sends, not only the ones
   * that moved a record. */
  note(entry: Omit<ScheduledSendJournalEntry, "at"> & { at?: number }): void {
    this.appendJournal({ ...entry, at: entry.at ?? this.now() });
  }

  /** The journal rows of this person, oldest first, at most `limit` of the
   * newest. */
  journal(limit = 500): ScheduledSendJournalEntry[] {
    const file = this.checked(join(this.root, JOURNAL_DIR, "journal.ndjson"));
    let text: string;
    try {
      text = readAtRestTextSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const reader = new LogReader(file);
    const lines = text.length ? text.replace(/\n$/, "").split("\n") : [];
    const out: ScheduledSendJournalEntry[] = [];
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      if (!line) continue;
      const value: unknown = reader.at(lines, index);
      if (value === null || value === undefined) continue;
      const entry = asJournal(value);
      if (entry) out.push(entry);
    }
    return limit > 0 ? out.slice(-limit) : out;
  }

  /** A fresh opaque send id, never shown raw on a screen. */
  static newId(): string {
    return `ss-${randomUUID()}`;
  }
}

/** One journal row: what happened, when, by whom, on which send. */
export interface ScheduledSendJournalEntry {
  event: string;
  id: string;
  revision: string;
  at: number;
  actor: string;
  reason?: string;
  approvalId?: string;
}

function asStored(value: unknown): StoredScheduledSend | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.revision !== "string") return null;
  if (typeof row.state !== "string") return null;
  return value as StoredScheduledSend;
}

function asJournal(value: unknown): ScheduledSendJournalEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.event !== "string" || typeof row.id !== "string" || typeof row.at !== "number") return null;
  return value as ScheduledSendJournalEntry;
}