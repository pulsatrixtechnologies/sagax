// What changed in a person's Memory, and a way back.
//
// The same journal as a bot's notes (server/memory/memory-journal.ts), at
// the level of the person: a row is built with that module's own diff, caps
// and redaction, and holds the same fields per file. Two things differ. A
// row may touch several records, because one act of the person or of the
// Memory is one row and one undo (a copy of an old store, a source removed
// with its facts). And the rows live in the person's own folder, beside the
// records, sealed at rest with them under that person's key: no folder of
// the server holds a member's history, so it leaves with their space.
//
// The file is small and rewritten whole (atomic, 0600): the newest
// MAX_ROWS rows within MAX_BYTES; the oldest rows go first.
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { noteAtRestWrite, readAtRestTextSync, type ContentScope } from "../encryption/content-at-rest.ts";
import { BEFORE_CAP, DIFF_CAP, unifiedDiff, type MemoryChangeKind } from "../memory/memory-journal.ts";
import { hashMemoryText } from "../memory/memory-store.ts";
import { redactSecretsInText } from "../redact.ts";

/** Who changed the Memory: the person, one of their bots, the background
 * upkeep, an import, or the copy of the old stores. */
export type PersonMemoryActor = "person" | "bot" | "upkeep" | "import" | "migration";

export interface PersonMemoryFileChange {
  /** The record's id (`people/ada-example`) or a file of the folder (`sources.md`). */
  path: string;
  kind: MemoryChangeKind;
  beforeHash: string | null;
  afterHash: string | null;
  /** The full prior text, redacted; null for a created file. */
  before: string | null;
}

export interface PersonMemoryChange {
  id: string;
  at: number;
  actor: PersonMemoryActor;
  /** How it got there: "ui", "api", "revert", "migration", "migration-undo". */
  via: string;
  /** What the row is about, in a few plain words. */
  label: string;
  files: PersonMemoryFileChange[];
  /** Unified diff of every file, capped at DIFF_CAP characters in all. */
  diff: string;
  added: number;
  removed: number;
  canRevert: boolean;
  revertUnavailableReason?: string;
  /** The row this one undid. */
  undoes?: string;
  botId?: string;
  threadId?: string;
  /** The words a correction changed, for the changes window. */
  summary?: { from: string; to: string } | { erased: string };
}

export interface PersonMemoryChangeInput {
  actor: PersonMemoryActor;
  via: string;
  label: string;
  files: ReadonlyArray<{ path: string; before: string | null; after: string | null }>;
  undoes?: string;
  botId?: string;
  threadId?: string;
  summary?: { from: string; to: string } | { erased: string };
}

export const PERSON_JOURNAL_MAX_ROWS = 300;
export const PERSON_JOURNAL_MAX_BYTES = 4 * 1024 * 1024;

function isChange(value: unknown): value is PersonMemoryChange {
  if (typeof value !== "object" || value === null) return false;
  // SAFETY: shape probe on a parsed JSON line; the fields an undo keys on are checked here
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && typeof row.at === "number" && Array.isArray(row.files) && typeof row.canRevert === "boolean";
}

export class PersonMemoryJournal {
  private readonly resolveFile: () => string;

  private get file(): string {
    return this.resolveFile();
  }
  private readonly scope: ContentScope | undefined;
  private readonly now: () => number;

  constructor(file: string | (() => string), options: { scope?: ContentScope; now?: () => number } = {}) {
    this.resolveFile = typeof file === "string" ? () => file : file;
    this.scope = options.scope;
    this.now = options.now ?? Date.now;
  }

  /** Oldest first, as stored. A missing file is an empty history; a torn or
   * foreign line is skipped. */
  private rows(): PersonMemoryChange[] {
    let text: string;
    try {
      text = readAtRestTextSync(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const rows: PersonMemoryChange[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const value: unknown = JSON.parse(line);
        if (isChange(value)) rows.push(value);
      } catch { /* a torn line: not a row */ }
    }
    return rows;
  }

  private write(rows: PersonMemoryChange[]): void {
    let kept = rows.slice(-PERSON_JOURNAL_MAX_ROWS);
    let lines = kept.map((row) => JSON.stringify(row));
    let bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line, "utf8") + 1, 0);
    // the newest row always stays, whatever it weighs
    while (lines.length > 1 && bytes > PERSON_JOURNAL_MAX_BYTES) {
      bytes -= Buffer.byteLength(lines[0]!, "utf8") + 1;
      lines = lines.slice(1);
      kept = kept.slice(1);
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, lines.length ? `${lines.join("\n")}\n` : "", { mode: 0o600 });
    noteAtRestWrite(this.file, this.scope);
  }

  /** One row for one change, whatever number of files it touched. Files
   * whose text did not change are left out; no changed file, no row. */
  record(input: PersonMemoryChangeInput): PersonMemoryChange | null {
    const changed = input.files.filter((file) => file.before !== file.after);
    if (!changed.length) return null;
    let canRevert = true;
    let revertUnavailableReason: string | undefined;
    let diff = "";
    let added = 0;
    let removed = 0;
    const files: PersonMemoryFileChange[] = changed.map((file) => {
      const part = unifiedDiff(file.before ?? "", file.after ?? "", file.path, Math.max(0, DIFF_CAP - diff.length));
      added += part.added;
      removed += part.removed;
      if (diff.length < DIFF_CAP) diff += `${diff ? "\n" : ""}${redactSecretsInText(part.text)}`;
      let before: string | null = null;
      if (file.before !== null) {
        if (Buffer.byteLength(file.before, "utf8") > BEFORE_CAP) {
          canRevert = false;
          revertUnavailableReason = "The earlier version was too large to keep, so this change cannot be reverted.";
        } else {
          before = redactSecretsInText(file.before);
          if (before !== file.before) {
            // a redacted body is not the body that was there
            canRevert = false;
            revertUnavailableReason = "The earlier version contained sensitive text that was hidden, so it cannot be restored exactly.";
          }
        }
      }
      return {
        path: file.path,
        kind: file.before === null ? "created" : file.after === null ? "deleted" : "edited",
        beforeHash: file.before === null ? null : hashMemoryText(file.before),
        afterHash: file.after === null ? null : hashMemoryText(file.after),
        before,
      };
    });
    const row: PersonMemoryChange = {
      id: randomUUID(),
      at: this.now(),
      actor: input.actor,
      via: input.via,
      label: input.label.replace(/\s+/g, " ").trim().slice(0, 200),
      files,
      diff: diff.slice(0, DIFF_CAP),
      added,
      removed,
      canRevert,
      ...(input.summary ? { summary: input.summary } : {}),
    };
    if (revertUnavailableReason) row.revertUnavailableReason = revertUnavailableReason;
    if (input.undoes) row.undoes = input.undoes;
    if (input.botId) row.botId = input.botId;
    if (input.threadId) row.threadId = input.threadId;
    this.write([...this.rows(), row]);
    return row;
  }

  /** Newest first. */
  list(limit = 50): PersonMemoryChange[] {
    const rows = this.rows();
    return rows.slice(-Math.min(PERSON_JOURNAL_MAX_ROWS, Math.max(1, limit))).reverse();
  }

  find(id: string): PersonMemoryChange | null {
    return this.rows().find((row) => row.id === id) ?? null;
  }

  /** The change "Undo" takes back: the newest one that stands. A change
   * already undone is passed over, so undoing twice walks back two changes;
   * a change brought back (its undo undone) stands again. */
  lastStanding(): PersonMemoryChange | null {
    const rows = this.rows();
    const byId = new Map(rows.map((row) => [row.id, row]));
    const undone = new Set<string>();
    for (const row of rows) {
      if (!row.undoes) continue;
      const target = byId.get(row.undoes);
      if (target?.undoes) undone.delete(target.undoes);
      else undone.add(row.undoes);
    }
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i]!;
      if (!row.undoes && !undone.has(row.id) && row.canRevert) return row;
    }
    return null;
  }
}
