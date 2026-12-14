// The folder of one person's Memory: its records, read and written safely.
//
//   memory/
//     people/<name>.md      people/me.md is the person's own record
//     companies/ projects/ decisions/ promises/ documents/ groups/
//     sources.md            the list of sources, as the person reads it
//     .journal/changes.ndjson   what changed, and a way back (record-journal.ts)
//     .state/               machine files that can be rebuilt or resumed
//
// One instance answers for one folder, so for one person: nothing here takes
// a person's id, and an id of a record never leaves the folder (a kind's
// folder and one file name, no link followed). A write is atomic, owner-only
// and redacted like a bot's notes (server/memory/memory-store.ts), refused
// when the file changed since the caller read it, and is one row of the
// person's journal. The files are sealed at rest under the person's key.
import { existsSync, lstatSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { noteAtRestWrite, readAtRestTextSync, registerAtRestRoot, type ContentScope } from "../encryption/content-at-rest.ts";
import { foldForMatch } from "../memory/memory-entries.ts";
import { MemoryStoreError, hashMemoryText, parseMemoryPath } from "../memory/memory-store.ts";
import { redactSecretsInText } from "../redact.ts";
import { MEMORY_FILE_MAX_BYTES } from "../workspace/workspace.ts";
import {
  OWN_RECORD_ID,
  RECORD_FOLDERS,
  RECORD_KINDS,
  liveFacts,
  parseRecord,
  recordFacts,
  recordSlug,
  type RecordDoc,
  type RecordHeaderKind,
  type RecordKind,
} from "./record-format.ts";
import { PersonMemoryJournal, type PersonMemoryActor, type PersonMemoryChange } from "./record-journal.ts";

export const SOURCES_FILE = "sources.md";
const FOLDER_KINDS = new Map<string, RecordKind>(RECORD_KINDS.map((kind) => [RECORD_FOLDERS[kind], kind]));
const NAME = /^[^/\\\0\r\n]{1,120}$/;

export interface RecordRef {
  id: string;
  folder: string;
  name: string;
  kind: RecordHeaderKind;
}

/** A record's id, `<folder>/<name>`: one of the kinds' folders and one file
 * name. Anything else names nothing (a path, a hidden file, another folder). */
export function parseRecordId(id: unknown): RecordRef | null {
  if (typeof id !== "string") return null;
  const slash = id.indexOf("/");
  if (slash === -1) return null;
  const folder = id.slice(0, slash);
  const name = id.slice(slash + 1);
  const kind = FOLDER_KINDS.get(folder);
  if (!kind || !NAME.test(name) || name.startsWith(".") || name === ".." || name.trim() !== name) return null;
  return { id, folder, name, kind: id === OWN_RECORD_ID ? "me" : kind };
}

export interface RecordSummary {
  id: string;
  kind: RecordHeaderKind;
  title: string;
  description?: string;
  aliases: string[];
  tags: string[];
  /** Facts that hold today (not struck through). */
  factCount: number;
  /** The day of the newest fact, when the record has one. */
  latest: string | null;
  /** When the file last changed, in milliseconds. */
  updatedAt: number;
  /** The person changed it by hand, in the app or in an editor. */
  edited: boolean;
  due?: string;
  state?: string;
}

export interface StoredRecord extends RecordSummary {
  text: string;
  /** sha256 of `text`; sent back as expectedHash on a save. */
  hash: string;
  doc: RecordDoc;
}

export interface RecordSearchHit {
  id: string;
  kind: RecordHeaderKind;
  title: string;
  /** Where the words were found first: the title, another name, or a fact. */
  where: "title" | "alias" | "fact" | "text";
  /** The facts that hold the words, newest first, a few at most. */
  facts: Array<{ mark: string; date: string; text: string; source: string }>;
}

export interface WriteMeta {
  actor: PersonMemoryActor;
  via: string;
  label?: string;
  botId?: string;
  threadId?: string;
  undoes?: string;
  /** The words a correction changed, kept on the journal row. */
  summary?: { from: string; to: string } | { erased: string };
}

export interface PersonRecordsOptions {
  /** The person's `memory/` folder. */
  root: string;
  /** Whose key seals the files, and the name their sealed context carries. */
  seal?: { scope: ContentScope; label: string };
  now?: () => number;
  /** Where one of this person's own bots keeps a note (`MEMORY.md`, `memory/<topic>.md`).
   * Unset: a note id is refused, so a test never writes a real workspace. */
  noteFile?: (botId: string, path: string) => string;
}

/** The words of a search, folded like the text they are matched against:
 * case, width and accents aside. */
export function searchWords(text: string): string[] {
  return [...new Set(foldForSearch(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 2))];
}

function foldForSearch(text: string): string {
  return foldForMatch(text).normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export class PersonRecords {
  readonly root: string;
  readonly journal: PersonMemoryJournal;
  private readonly scope: ContentScope | undefined;
  private readonly noteFile: ((botId: string, path: string) => string) | undefined;
  private readonly cache = new Map<string, { mtimeMs: number; size: number; record: StoredRecord }>();
  /** The hash of each file as the Memory last wrote it on its own; a file
   * that no longer matches was changed by the person in an editor. */
  private machine: Record<string, string> | null = null;

  constructor(options: PersonRecordsOptions) {
    this.root = options.root;
    this.scope = options.seal?.scope;
    this.noteFile = options.noteFile;
    this.journal = new PersonMemoryJournal(() => this.checked(join(this.root, ".journal", "changes.ndjson")), { scope: this.scope, now: options.now });
    if (options.seal) {
      const context = `person-memory/${options.seal.label}`;
      const scope = options.seal.scope;
      registerAtRestRoot({
        id: `person-memory:${options.seal.label}`,
        dir: this.root,
        context: () => context,
        files: () => this.contentFiles().map((path) => ({ path, scope })),
      });
    }
  }

  // ── paths ───────────────────────────────────────────────────────────

  private contentFiles(): string[] {
    const files = [join(this.root, ".state", "migration.json"), join(this.root, ".state", "written.json"), join(this.root, SOURCES_FILE), join(this.root, ".journal", "changes.ndjson")].filter((path) => existsSync(this.checked(path)));
    for (const folder of FOLDER_KINDS.keys()) for (const name of this.names(folder)) files.push(join(this.root, folder, `${name}.md`));
    return files;
  }

  /** The record files of a folder. A link is never followed: a record is a
   * plain file of this folder. */
  private names(folder: string): string[] {
    const dir = join(this.root, folder);
    try {
      if (lstatSync(this.root).isSymbolicLink() || lstatSync(dir).isSymbolicLink()) return [];
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && !entry.name.startsWith("."))
        .map((entry) => entry.name.slice(0, -3))
        .filter((name) => parseRecordId(`${folder}/${name}`) !== null);
    } catch {
      return [];
    }
  }

  private pathOf(ref: RecordRef): string {
    const dir = join(this.root, ref.folder);
    const path = join(dir, `${ref.name}.md`);
    return this.checked(path);
  }

  private checked(path: string): string {
    for (const candidate of [this.root, dirname(path), path]) {
      try {
        if (lstatSync(candidate).isSymbolicLink()) throw new MemoryStoreError("path", 400, "a record is a plain file of the memory folder");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return path;
  }

  private refOf(id: string): RecordRef {
    const ref = parseRecordId(id);
    if (!ref) throw new MemoryStoreError("path", 400, "no such record");
    return ref;
  }

  private statePath(name: string): string {
    return this.checked(join(this.root, ".state", name));
  }

  /** Never replace unreadable migration state with a fresh import. */
  readState<T>(name: string): T | null {
    try {
      return JSON.parse(readAtRestTextSync(this.statePath(name))) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  writeState(name: string, value: unknown, durable = true): void {
    const path = this.statePath(name);
    mkdirSync(join(this.root, ".state"), { recursive: true, mode: 0o700 });
    writeFileAtomic(path, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600, durable });
    noteAtRestWrite(path, this.scope);
  }

  /** Recover the machine stamp if the process stopped after writing a file
   * but before writing the batch's hashes. Only identical bytes qualify. */
  recoverWritten(expected: Record<string, string>): Set<string> {
    const found = new Set<string>();
    for (const [id, hash] of Object.entries(expected)) {
      if (this.read(id)?.hash !== hash) continue;
      this.machineHashes()[id] = hash;
      this.cache.delete(id);
      found.add(id);
    }
    if (found.size) this.writeState("written.json", this.machineHashes());
    return found;
  }

  private machineHashes(): Record<string, string> {
    return (this.machine ??= this.readState<Record<string, string>>("written.json") ?? {});
  }

  // ── reading ─────────────────────────────────────────────────────────

  /** The text of a file of the folder, or null when there is none. */
  private textAt(path: string): string | null {
    try {
      return readAtRestTextSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  read(id: string): StoredRecord | null {
    const ref = parseRecordId(id);
    if (!ref) return null;
    const path = this.pathOf(ref);
    let stat;
    try { stat = statSync(path); } catch { return null; }
    if (!stat.isFile()) return null;
    const known = this.cache.get(id);
    if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) return known.record;
    const text = this.textAt(path);
    if (text === null) return null;
    const record = this.describe(ref, text, stat.mtimeMs);
    if (this.cache.size > 5_000) this.cache.clear();
    this.cache.set(id, { mtimeMs: stat.mtimeMs, size: stat.size, record });
    return record;
  }

  private describe(ref: RecordRef, text: string, updatedAt: number): StoredRecord {
    const doc = parseRecord(text, { kind: ref.kind, title: ref.name.replace(/[-_]+/g, " ") });
    // the folder says what a record is: a file moved by hand follows it
    const kind = ref.kind;
    const hash = hashMemoryText(text);
    const written = this.machineHashes()[ref.id];
    const facts = recordFacts(doc);
    const latest = facts.reduce<string | null>((max, fact) => (max === null || fact.date > max ? fact.date : max), null);
    return {
      id: ref.id,
      kind,
      title: doc.header.title || ref.name,
      ...(doc.header.description ? { description: doc.header.description } : {}),
      aliases: doc.header.aliases,
      tags: doc.header.tags,
      factCount: liveFacts(doc).length,
      latest,
      updatedAt,
      edited: doc.header.edited || written !== hash,
      ...(doc.header.due ? { due: doc.header.due } : {}),
      ...(doc.header.state ? { state: doc.header.state } : {}),
      text,
      hash,
      doc,
    };
  }

  /** Every record, or those of one kind: names first for what has a name,
   * newest first for what has a date. */
  list(kind?: RecordHeaderKind): StoredRecord[] {
    const folders = kind === undefined ? [...FOLDER_KINDS.keys()] : [RECORD_FOLDERS[kind === "me" ? "person" : kind]];
    const out: StoredRecord[] = [];
    for (const folder of folders) {
      for (const name of this.names(folder)) {
        const record = this.read(`${folder}/${name}`);
        if (record && (kind === undefined || record.kind === kind)) out.push(record);
      }
    }
    const dated = (record: StoredRecord) => record.kind === "decision" || record.kind === "promise";
    return out.sort((a, b) => (a.kind === b.kind && dated(a)
      ? (b.due ?? b.latest ?? "").localeCompare(a.due ?? a.latest ?? "") || a.title.localeCompare(b.title)
      : a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" })) || a.id.localeCompare(b.id));
  }

  /** Check migration destinations without opening every record. */
  recordIds(): Set<string> {
    const ids = new Set<string>();
    for (const folder of FOLDER_KINDS.keys()) {
      for (const name of this.names(folder)) ids.add(`${folder}/${name}`);
    }
    return ids;
  }

  /** How many records each kind holds, without opening a file. */
  counts(): Record<RecordHeaderKind, number> {
    const counts = { me: 0 } as Record<RecordHeaderKind, number>;
    for (const [folder, kind] of FOLDER_KINDS) {
      const names = this.names(folder);
      const own = kind === "person" && names.includes("me") ? 1 : 0;
      counts[kind] = names.length - own;
      if (own) counts.me = 1;
    }
    return counts;
  }

  /** Records whose title, other names, description or facts hold every
   * word, best first: a title before another name before a fact. */
  search(query: string, options: { kind?: RecordHeaderKind; limit?: number } = {}): RecordSearchHit[] {
    const words = searchWords(query);
    if (!words.length) return [];
    const holds = (text: string, list: readonly string[]) => {
      const folded = foldForSearch(text);
      return list.every((word) => folded.includes(word));
    };
    const scored: Array<{ rank: number; hit: RecordSearchHit; latest: string }> = [];
    for (const record of this.list(options.kind)) {
      const facts = recordFacts(record.doc);
      const names = [record.title, ...record.aliases];
      const all = [...names, record.description ?? "", ...record.tags, ...record.doc.intro, ...facts.map((fact) => fact.text)].join("\n");
      if (!holds(all, words)) continue;
      const matching = facts.filter((fact) => !fact.struck && words.some((word) => foldForSearch(fact.text).includes(word)))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 3)
        .map((fact) => ({ mark: fact.mark, date: fact.date, text: fact.text, source: fact.source }));
      const where = holds(record.title, words) ? "title" : holds(names.join("\n"), words) ? "alias" : matching.length ? "fact" : "text";
      scored.push({ rank: where === "title" ? 0 : where === "alias" ? 1 : where === "fact" ? 2 : 3, latest: record.latest ?? "", hit: { id: record.id, kind: record.kind, title: record.title, where, facts: matching } });
    }
    scored.sort((a, b) => a.rank - b.rank || b.latest.localeCompare(a.latest) || a.hit.title.localeCompare(b.hit.title));
    return scored.slice(0, Math.min(200, Math.max(1, options.limit ?? 50))).map((entry) => entry.hit);
  }

  /** A free id for a new record of this kind and title. */
  freeId(kind: RecordKind, title: string, prefix = ""): string {
    const folder = RECORD_FOLDERS[kind];
    const taken = new Set(this.names(folder).map((name) => name.toLowerCase()));
    const base = `${prefix}${recordSlug(redactSecretsInText(title))}`;
    let name = base;
    for (let n = 2; taken.has(name) || (kind === "person" && name === "me"); n += 1) name = `${base}-${n}`;
    return `${folder}/${name}`;
  }

  sourcesText(): string {
    return this.textAt(this.checked(join(this.root, SOURCES_FILE))) ?? "";
  }

  /** `sources.md` as the Memory computes it from the records: a listing it
   * keeps current on its own, so not a change of the journal. */
  writeSourcesList(text: string): void {
    if (this.sourcesText() === text) return;
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    this.put(join(this.root, SOURCES_FILE), text);
  }

  // ── writing ─────────────────────────────────────────────────────────

  private put(path: string, text: string | null, scope: ContentScope | undefined = this.scope): void {
    if (text === null) {
      try { unlinkSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      return;
    }
    writeFileAtomic(path, text, { mode: 0o600 });
    noteAtRestWrite(path, scope);
  }

  /** A bot note named `bot:<botId>|<relative path>`, or null when `id` is a record. */
  private noteOf(id: string): { botId: string; rel: string } | null {
    const match = /^bot:([^|]+)\|([^|]+)$/.exec(id);
    if (!match) return null;
    const botId = match[1]!;
    const rel = match[2]!;
    if (!/^[\w-]{1,128}$/.test(botId)) throw new MemoryStoreError("path", 400, "no such record");
    parseMemoryPath(rel);
    return { botId, rel };
  }

  /** The text of one of this person's bot notes, or null when it cannot be read. */
  noteBytes(id: string): string | null {
    try {
      if (!this.noteOf(id)) return null;
      return this.textAt(this.pathFor(id));
    } catch {
      return null;
    }
  }

  private pathFor(file: string): string {
    const note = this.noteOf(file);
    if (note) {
      if (!this.noteFile) throw new MemoryStoreError("path", 400, "no such record");
      const path = this.noteFile(note.botId, note.rel);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      return this.checked(path);
    }
    if (file === SOURCES_FILE) return this.checked(join(this.root, SOURCES_FILE));
    const ref = this.refOf(file);
    const path = this.pathOf(ref);
    mkdirSync(join(this.root, ref.folder), { recursive: true, mode: 0o700 });
    return path;
  }

  private plan(change: { id: string; text: string | null; expectedHash?: string }): { id: string; path: string; before: string | null; after: string | null; scope?: ContentScope } {
    const note = this.noteOf(change.id);
    const path = this.pathFor(change.id);
    const before = this.textAt(path);
    const after = change.text === null ? null : redactSecretsInText(change.text);
    if (after !== null && Buffer.byteLength(after, "utf8") > MEMORY_FILE_MAX_BYTES) {
      throw new MemoryStoreError("too-large", 413, `a record is capped at ${Math.round(MEMORY_FILE_MAX_BYTES / 1024)}KB`);
    }
    const currentHash = hashMemoryText(before ?? "");
    if (change.expectedHash !== undefined && change.expectedHash !== currentHash) {
      throw new MemoryStoreError("conflict", 409, "this record changed since you opened it: reload to see the new version, or save again to overwrite it", { currentHash, current: before ?? "" });
    }
    return { id: change.id, path, before, after, ...(note ? { scope: { bot: note.botId } } : {}) };
  }

  /** Writes one planned file. A write the Memory makes on its own records
   * the file's hash, so the file does not read as edited by hand. */
  private commit(change: { id: string; path: string; before: string | null; after: string | null; scope?: ContentScope }, machine: boolean): boolean {
    if (change.before !== change.after) this.put(change.path, change.after, change.scope);
    this.cache.delete(change.id);
    const hashes = this.machineHashes();
    const next = change.after === null ? undefined : machine ? hashMemoryText(change.after) : hashes[change.id];
    if (hashes[change.id] === next) return false;
    if (next === undefined) delete hashes[change.id];
    else hashes[change.id] = next;
    return true;
  }

  private journalRow(planned: ReadonlyArray<{ id: string; before: string | null; after: string | null }>, meta: WriteMeta): PersonMemoryChange | null {
    return this.journal.record({
      actor: meta.actor,
      via: meta.via,
      label: meta.label ?? (planned.length === 1 ? planned[0]!.id : `${planned.length} records`),
      files: planned.map((change) => ({ path: change.id, before: change.before, after: change.after })),
      ...(meta.undoes ? { undoes: meta.undoes } : {}),
      ...(meta.botId ? { botId: meta.botId } : {}),
      ...(meta.threadId ? { threadId: meta.threadId } : {}),
      ...(meta.summary ? { summary: meta.summary } : {}),
    });
  }

  /** Several files changed as one act: one journal row, one undo. `text`
   * null deletes the file. Every file is checked before the first is
   * written, so a refused save (409, 413, a path) changes nothing. */
  apply(changes: ReadonlyArray<{ id: string; text: string | null; expectedHash?: string }>, meta: WriteMeta & { machine?: boolean }): PersonMemoryChange | null {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const planned = changes.map((change) => this.plan(change));
    let hashesChanged = false;
    for (const change of planned) hashesChanged = this.commit(change, meta.machine === true) || hashesChanged;
    if (hashesChanged) this.writeState("written.json", this.machineHashes(), false);
    return this.journalRow(planned, meta);
  }

  /** The same act for a long list written by the Memory itself (the copy of
   * an old store): the server answers other requests between two files, a
   * file the person changed meanwhile is skipped and named, and the whole
   * list is still one journal row. */
  async applyInBackground(changes: ReadonlyArray<{ id: string; text: string | null; expectedHash?: string }>, meta: WriteMeta): Promise<{ change: PersonMemoryChange | null; skipped: string[] }> {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const written: Array<{ id: string; before: string | null; after: string | null }> = [];
    const skipped: string[] = [];
    let hashesChanged = false;
    for (const change of changes) {
      try {
        const planned = this.plan(change);
        hashesChanged = this.commit(planned, true) || hashesChanged;
        written.push(planned);
      } catch (error) {
        if (!(error instanceof MemoryStoreError)) throw error;
        skipped.push(change.id);
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    if (hashesChanged) this.writeState("written.json", this.machineHashes(), false);
    return { change: this.journalRow(written, meta), skipped };
  }

  /** One record saved: refused (409) when the file is no longer what the
   * caller read. */
  save(id: string, text: string, meta: WriteMeta & { expectedHash?: string; machine?: boolean }): { record: StoredRecord; change: PersonMemoryChange | null } {
    this.refOf(id);
    const change = this.apply([{ id, text, ...(meta.expectedHash !== undefined ? { expectedHash: meta.expectedHash } : {}) }], meta);
    return { record: this.read(id)!, change };
  }

  remove(id: string, meta: WriteMeta & { expectedHash?: string }): PersonMemoryChange | null {
    this.refOf(id);
    if (this.read(id) === null) return null;
    return this.apply([{ id, text: null, ...(meta.expectedHash !== undefined ? { expectedHash: meta.expectedHash } : {}) }], meta);
  }

  /** Takes a change back: every file of the row returns to the text it had
   * before, and that is a row of its own, so an undo can be undone. With no
   * id, the newest change that stands. Unconditional like a bot's journal:
   * undoing an older row over newer ones is the person's call, and the new
   * row keeps the newer text. */
  undo(id?: string, meta: Partial<WriteMeta> = {}): { ok: true; undone: PersonMemoryChange; change: PersonMemoryChange | null } | { ok: false; status: number; error: string } {
    const row = id ? this.journal.find(id) : this.journal.lastStanding();
    if (!row) return { ok: false, status: 404, error: id ? "no such change" : "nothing to undo" };
    if (!row.canRevert) return { ok: false, status: 400, error: row.revertUnavailableReason ?? "this change cannot be reverted" };
    try {
      const change = this.apply(
        row.files.map((file) => ({ id: file.path, text: file.kind === "created" ? null : file.before ?? "", expectedHash: file.afterHash ?? hashMemoryText("") })).reverse(),
        { actor: meta.actor ?? "person", via: "revert", label: `Undo: ${row.label}`, undoes: row.id, ...(meta.threadId ? { threadId: meta.threadId } : {}) },
      );
      return { ok: true, undone: row, change };
    } catch (error) {
      if (error instanceof MemoryStoreError) return { ok: false, status: error.status, error: error.message };
      throw error;
    }
  }
}
