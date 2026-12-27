// One personal log. A state transition and its public audit projection are
// written by the same atomic rename. Only journalLineOf leaves this store.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LogReader, registerSealedLog, sealLogLine, type ContentScope } from "../encryption/content-at-rest.ts";
import { contentEncryptionOn } from "../messages/message-db.ts";
import { writeFileAtomic } from "../atomic.ts";
import { journalLineOf, type JournalLine, type ScheduledSendPreview } from "../../shared/scheduled-send.ts";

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

/** What a committed state may become, and nothing else. A settled send
 * (cancelled, sent, failed) never moves again (D-20261213-073): a cancelled
 * revision stays cancelled and can never leave. A send that is leaving is
 * sent or fails, never back to scheduled and never cancelled, and only a
 * claimed send is sent. The store refuses the rest, whatever the caller
 * passes. */
const NEXT_STATES: Record<StoredSendState, readonly StoredSendState[]> = {
  scheduled: ["leaving", "cancelled", "failed"],
  leaving: ["sent", "failed"],
  sent: [],
  cancelled: [],
  failed: [],
};

/** The stable identity of one row's source: whose draft, from which bot,
 * thread, message, with which draft identity. The content is NOT part of it:
 * an edited body stays the same message. */
function sourceKey(send: Pick<StoredScheduledSend, "owner" | "botId" | "threadId" | "messageId" | "draftKey">): string {
  return JSON.stringify([send.owner.trim().toLowerCase(), send.botId, send.threadId, send.messageId, send.draftKey]);
}

export function sameSource(send: StoredScheduledSend, source: { owner: string; botId: string; threadId: string; messageId: string; draftKey: string }): boolean {
  return sourceKey(send) === sourceKey(source);
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

// Only per-line sealing. Whole-file migration would break subsequent appends.
const JOURNAL_DIR = "scheduled-send-journals";

function registerJournalLog(root: string, scope: ContentScope): void {
  registerSealedLog({
    id: "scheduled-sends",
    dir: join(root, JOURNAL_DIR),
    scope: () => scope,
    projection: () => ({}),
  });
}

export interface PersonalApproval {
  person: string;
  draftKey: string;
  preview: ScheduledSendPreview;
}

type Entry = { approval: PersonalApproval } | { events: JournalLine[]; record?: StoredScheduledSend };

export class ScheduledSendStore {
  readonly root: string;
  readonly now: () => number;
  private readonly file: string;

  constructor(options: ScheduledSendStoreOptions) {
    this.root = options.root;
    this.now = options.now ?? Date.now;
    this.file = join(this.root, JOURNAL_DIR, "journal.ndjson");
    if (options.seal) {
      registerJournalLog(this.root, options.seal.scope);
    }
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

  private text(): string {
    try {
      return readFileSync(this.checked(this.file), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    }
  }

  private entries(): Entry[] {
    const lines = this.text().split("\n");
    if (lines.pop()) throw new ScheduledSendStoreError("unreadable", 409, "Incomplete scheduled send history.");
    const reader = new LogReader(this.file);
    return lines.map((_, index) => {
      const entry = reader.at(lines, index) as Entry | null;
      if (!entry || !("approval" in entry || "events" in entry)) {
        throw new ScheduledSendStoreError("unreadable", 409, "Cannot read the scheduled send history.");
      }
      return entry;
    });
  }

  // The trusted card handler saves the person's Allow independently of
  // submission. A card cannot be rebound, even after cancellation.
  saveApproval(approval: PersonalApproval): void {
    this.serialize(() => {
      if (!approval.preview.approvalId || this.approval(approval.person, approval.preview.approvalId)) {
        throw new ScheduledSendStoreError("conflict", 409, "This card already has an approval.");
      }
      this.append({ approval });
    });
  }

  approval(person: string, id: string): PersonalApproval | undefined {
    for (const row of this.entries()) {
      if ("approval" in row && sameFile(row.approval.person, person) && row.approval.preview.approvalId === id) return row.approval;
    }
    return undefined;
  }

  list(): StoredScheduledSend[] {
    const latest = new Map<string, StoredScheduledSend>();
    for (const row of this.entries()) if ("record" in row && row.record) latest.set(row.record.id, row.record);
    return [...latest.values()].sort((a, b) => b.committedAt - a.committedAt || a.id.localeCompare(b.id));
  }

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
    if (!ID.test(id)) throw new ScheduledSendStoreError("id", 400, "no such scheduled send");
    return this.list().find(row => row.id === id) ?? null;
  }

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

  commit(input: {
    id: string;
    actor: string;
    state: StoredSendState;
    /** The state and revision the caller read: the record must still hold
     * them. Required: a move is always decided on a state that was read. */
    expect: { state: StoredSendState; revision: string };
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
      const current = this.read(input.id);
      if (!current) throw new ScheduledSendStoreError("not-found", 404, "no such scheduled send");
      // a caller that names nothing (untyped) is refused like one that
      // names a state the record no longer holds
      const expected = input.expect as { state: StoredSendState; revision: string } | undefined;
      if (!expected || current.state !== expected.state || current.revision !== expected.revision) {
        throw new ScheduledSendStoreError("conflict", 409, "this scheduled send changed since you read it: reload to see the new version");
      }
      // checked on the committed row, under the writer: no caller can name
      // its way around it (a matching `expect` is not a permission)
      if (!NEXT_STATES[current.state].includes(input.state)) {
        throw isActiveState(current.state)
          ? new ScheduledSendStoreError("transition", 409, `a send that is ${current.state} cannot become ${input.state}`)
          : new ScheduledSendStoreError("already-settled", 409, "this scheduled send already settled: it never moves again");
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
      this.append({ record: next, events: [journalLineOf({
        event: input.event, id: next.id, revision: next.revision, digest: next.digest,
        at: next.committedAt, actor: input.actor, approvalId: next.approvalId,
        ...(input.reason ? { reason: input.reason } : {}),
      })] });
    });
  }

  create(send: StoredScheduledSend, event: JournalLine["event"], reason?: string, replaces = send.previous): void {
    this.serialize(() => {
      const rows = this.list();
      if (!ID.test(send.id)) throw new ScheduledSendStoreError("id", 400, "no such scheduled send");
      if (rows.some(row => row.id === send.id)) throw new ScheduledSendStoreError("exists", 409, "this scheduled send already exists");
      if (isActiveState(send.state) && rows.some(row => isActiveState(row.state) && sameSource(row, send))) {
        throw new ScheduledSendStoreError("duplicate-source", 409, "this draft already has a scheduled send");
      }
      if (rows.some(row => sameFile(row.owner, send.owner) && row.approvalId === send.approvalId)) {
        throw new ScheduledSendStoreError("conflict", 409, "This approval has already been used.");
      }
      if (replaces || send.previous) {
        const old = rows.find(row => row.id === replaces);
        if (!old || old.state !== "cancelled" || !sameSource(old, send) || send.previous !== replaces) {
          throw new ScheduledSendStoreError("conflict", 409, "Cancel this draft before replacing it.");
        }
      }
      const common = { id: send.id, revision: send.revision, digest: send.digest, at: send.committedAt,
        actor: send.approvedBy, approvalId: send.approvalId };
      const events: JournalLine[] = [];
      if (replaces) events.push(journalLineOf({ ...common, event: "replaced", reason: replaces }));
      events.push(journalLineOf({ ...common, event, ...(reason && event !== "approved" ? { reason } : {}) }));
      this.append({ record: send, events });
    });
  }

  private append(entry: Entry): void {
    const existing = this.text();
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const raw = JSON.stringify(entry);
    const line = sealLogLine(this.file, entry, raw);
    // The general log helper can fall back to plain text while keys load.
    // A draft must never hit disk in that interval.
    if (contentEncryptionOn() && line === raw) {
      throw new ScheduledSendStoreError("unavailable", 503, "Scheduled send encryption is unavailable.");
    }
    writeFileAtomic(this.file, existing + line + "\n", { mode: 0o600 });
  }

  // An empty SQLite database provides a crash-released, cross-process
  // writer lock. No draft data enters SQLite. A busy writer never queues.
  private serialize<T>(act: () => T): T {
    this.checked(this.file);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const lock = new DatabaseSync(this.checked(join(this.root, "writer.sqlite")));
    try {
      try {
        lock.exec("BEGIN IMMEDIATE");
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error;
        throw new ScheduledSendStoreError("conflict", 409, "Another writer is updating this schedule.");
      }
      return act();
    } finally {
      lock.close();
    }
  }

  note(entry: JournalLine): void {
    this.serialize(() => this.append({ events: [journalLineOf(entry)] }));
  }

  journal(limit = 500): JournalLine[] {
    const events = this.entries().flatMap(row => "events" in row ? row.events : []);
    return limit > 0 ? events.slice(-limit) : events;
  }

  static newId(): string {
    return `ss-${randomUUID()}`;
  }
}
