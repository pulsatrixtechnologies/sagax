// The live document of one Page (several people writing at once).
//
// One Yjs text beside the version files, never inside them. The first person
// who may edit to connect seeds it from the latest version. After that the
// document is an append-only log of Yjs updates plus a compact snapshot, both
// under published-pages/<pageId>/live (0600). A version file is still written
// only by the existing edit path: when the last connection leaves and the
// text differs, and when a solo POST /versions replaces the document.
// Keystrokes do not create versions.
//
// Every version this file makes waits for the Page's person: a checkpoint
// never replaces the published version, "keep updated" or not. Text typed
// since the last version is "unsaved": a revoke, a delete, a solo save, a
// removal that empties the room and the next join file it first, from memory
// or from the log a previous run left. A copy with nothing unsaved that a
// later version replaced (a bot's, while nobody wrote) is dropped, never
// filed again. Unsaved text that cannot be filed (no room, a failed write)
// stays in the live files until it can be, or until the Page's person
// clears them: a solo save and a delete are refused with that reason.
//
// The log's bytes count in pageRoom through bytes(). An update that would
// pass the cap is refused and the text already stored stays. A failed disk
// write is not acknowledged. An unreadable log refuses the session; the
// Page's person clears only the live files and the versions keep serving.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";

import { writeFileAtomic } from "../atomic.ts";
import { pageMayEdit, type PageViewer } from "./published-page-access.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import type { PageError, PageRecord, PublishedPages } from "./published-pages.ts";
import type { PageLiveSessions } from "./page-record-types.ts";

/** The one string every kind of Page edits. */
export const PAGE_SESSION_TEXT = "source";

export interface PageCaret {
  anchor: number;
  head: number;
}

export interface PageSessionWriter {
  id: string;
  name: string;
  caret: PageCaret | null;
}

export interface PageSessionHandlers {
  update(update: Uint8Array): void;
  writers(writers: PageSessionWriter[]): void;
  error(error: { code: string; error: string }): void;
  close(): void;
}

/** One open connection. listen() before yielding: updates that land first
 * would otherwise have nowhere to go. */
export interface PageSessionJoin {
  id: string;
  name: string;
  state: Uint8Array;
  writers: PageSessionWriter[];
  push(update: Uint8Array): Promise<void>;
  move(caret: PageCaret | null): Promise<void>;
  leave(): Promise<void>;
  listen(handlers: PageSessionHandlers): void;
}

export interface PageSessionDeps {
  pages: PublishedPages;
  /** Secret-shaped text out of a checkpoint, the same cleaner as POST /versions. */
  redact?(text: string): string;
}

const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;
const LIVE_SESSION = "This page is being written. Save again when that session has closed.";
const UNREADABLE = "The live document could not be read. Its person can clear it and save again.";
const PERSIST = "The live document could not be saved. The last saved text is unchanged.";
const UNFILED = "This save was not made: text typed earlier in this page could not be saved as a version first.";
const TOO_LARGE = `content: at most ${PAGE_LIMITS.contentBytes / 1024} KB.`;

function refuse(status: PageError["status"], code: string, error: string): PageError {
  return { ok: false, status, code, error };
}

interface Conn {
  id: string;
  name: string;
  by?: string;
  /** Who this connection joined as: what the right to edit is read from again. */
  viewer: NonNullable<PageViewer>;
  caret: PageCaret | null;
  onUpdate: (update: Uint8Array) => void;
  onWriters: (writers: PageSessionWriter[]) => void;
  onError: (error: { code: string; error: string }) => void;
  onClose: () => void;
}

interface Room {
  doc: Doc;
  conns: Conn[];
  /** Text was typed since the last version this document was filed as. */
  unsaved: boolean;
}

const SETTLED = { ok: true as const };

/** Live documents for every Page in one content directory. */
export class PageSessions implements PageLiveSessions {
  private readonly rooms = new Map<string, Room>();
  private readonly tails = new Map<string, Promise<unknown>>();
  /** Turns queued and not yet run, per Page. */
  private readonly waiting = new Map<string, number>();
  private readonly root: string;
  private readonly deps: PageSessionDeps;

  constructor(root: string, deps: PageSessionDeps) {
    this.root = root;
    this.deps = deps;
  }

  /** Bytes of the live snapshot and log. PageRoom adds these to the Page. */
  bytes(pageId: string): number {
    if (!PAGE_ID.test(pageId)) return 0;
    let total = 0;
    for (const name of ["snapshot", "log"]) {
      try { total += statSync(join(this.folder(pageId), name)).size; } catch { /* not written yet */ }
    }
    return total;
  }

  /** Whether a live file is on disk, readable or not. */
  stored(pageId: string): boolean {
    return existsSync(join(this.folder(pageId), "snapshot")) || existsSync(join(this.folder(pageId), "log"));
  }

  /** The text in memory, or null when this process has not opened the Page. */
  text(pageId: string): string | null {
    const room = this.rooms.get(pageId);
    return room ? room.doc.getText(PAGE_SESSION_TEXT).toString() : null;
  }

  openCount(pageId: string): number {
    return this.rooms.get(pageId)?.conns.length ?? 0;
  }

  /** People are writing in this Page: a connection is open, or a turn (a
   * join, an update) is queued and has not run. The registry reads it for
   * "keep updated": a version filed meanwhile waits for the Page's person. */
  busy(pageId: string): boolean {
    return this.openCount(pageId) > 0 || this.waiting.has(pageId);
  }

  /** Something of this Page's live document is here: a room, a queued turn
   * or a file. With none of them a revoke or a delete has nothing to settle. */
  holds(pageId: string): boolean {
    return this.rooms.has(pageId) || this.waiting.has(pageId) || (PAGE_ID.test(pageId) && this.stored(pageId));
  }

  /** A Page was deleted: drop the sockets and the memory. Do not write the
   * document back. A late append is removed with the live folder. */
  forget(pageId: string): void {
    void this.enqueue(pageId, () => {
      if (!PAGE_ID.test(pageId)) return;
      const room = this.rooms.get(pageId);
      if (room) {
        const conns = room.conns.splice(0);
        room.doc.destroy();
        this.rooms.delete(pageId);
        for (const conn of conns) conn.onClose();
      }
      rmSync(this.folder(pageId), { recursive: true, force: true });
    });
  }

  /** The Page's person drops the live files. Refused while someone is connected. */
  clear(pageId: string): Promise<{ ok: true } | PageError> {
    return this.enqueue(pageId, () => {
      if (this.openCount(pageId) > 0) return refuse(409, "live_session", LIVE_SESSION);
      this.drop(pageId);
      return { ok: true as const };
    });
  }

  /** POST /versions while nobody is connected: the new version is the text,
   * so the live document must not keep the previous one. The right to edit
   * is read again here, in the queue: an editor removed while the request's
   * body was still arriving does not save. Text a previous session left
   * unsaved is filed first, so the save replaces nothing that is in no
   * version. When it cannot be filed the save is refused with that reason
   * and the live files stay: dropping them would erase the only copy. A log
   * that cannot be read refuses the save too, until the Page's person clears it. */
  commitAlone<T extends { ok: true } | PageError>(pageId: string, edit: () => T, viewer?: PageViewer): Promise<T | PageError> {
    return this.enqueue(pageId, () => {
      if (this.openCount(pageId) > 0) return refuse(409, "live_session", LIVE_SESSION);
      const page = this.deps.pages.get(pageId);
      if (!page || (viewer !== undefined && !pageMayEdit(page, viewer))) return refuse(404, "not_found", "This page does not exist.");
      const kept = this.idle(pageId);
      if (kept === "broken") return refuse(409, "live_unreadable", UNREADABLE);
      const unfiled = kept ? this.file(pageId, kept) : null;
      if (unfiled) return refuse(unfiled.status, unfiled.code, `${UNFILED} ${unfiled.error}`);
      const result = edit();
      if (result.ok) this.drop(pageId);
      return result;
    });
  }

  /** A revoke and a delete settle the Page first: text typed since the last
   * version becomes one more version (from memory, or from the log a previous
   * run left), then every socket closes. A version that could not be filed
   * is answered, never thrown: the sockets close all the same and the text
   * stays in the live files. The registry then stops a delete, which would
   * take those files, and lets a revoke go on, which keeps them. A log that
   * cannot be read holds nothing to file and stops neither. */
  snapshotAndClose(pageId: string, by?: string): Promise<{ ok: true } | PageError> {
    return this.enqueue(pageId, () => {
      const room = PAGE_ID.test(pageId) ? this.idle(pageId) : null;
      if (!room || room === "broken") return SETTLED;
      const refused = this.file(pageId, room, by);
      for (const conn of room.conns.splice(0)) conn.onClose();
      return refused ?? SETTLED;
    });
  }

  /** The editors list changed: every connection of a person who may no
   * longer write closes at once; the people who stay keep writing. */
  refreshAccess(pageId: string): void {
    if (!this.rooms.has(pageId) && !this.waiting.has(pageId)) return;
    void this.enqueue(pageId, () => {
      const room = this.rooms.get(pageId);
      const page = this.deps.pages.get(pageId);
      if (room && page) this.expel(pageId, room, room.conns.filter((conn) => !pageMayEdit(page, conn.viewer)));
    }).catch(() => undefined);
  }

  /** Open one connection. The route already decided this person may edit;
   * the right is read again here, in the queue, so a join that waited behind
   * the removal of its person does not land after it. */
  join(pageId: string, input: { name: string; by?: string; viewer?: NonNullable<PageViewer> }): Promise<{ ok: true; joined: PageSessionJoin } | PageError> {
    return this.enqueue(pageId, () => {
      if (!PAGE_ID.test(pageId)) return refuse(404, "not_found", "This page does not exist.");
      const page = this.deps.pages.get(pageId);
      const viewer = input.viewer ?? (input.by ? { principalId: input.by, computerOwner: false } : { computerOwner: true });
      if (!page || !pageMayEdit(page, viewer)) return refuse(404, "not_found", "This page does not exist.");
      let room = this.idle(pageId);
      if (room === "broken") return refuse(409, "live_unreadable", UNREADABLE);
      // nobody is connected: text left unsaved is filed first, and a copy a
      // later version replaced is dropped, so this writer starts from the
      // latest text and leaving files nothing that is already a version
      if (room && room.conns.length === 0) {
        this.file(pageId, room);
        room = this.rooms.get(pageId) ?? null;
      }
      if (!room) {
        const seeded = this.seed(this.deps.pages.get(pageId) ?? page);
        if ("ok" in seeded) return seeded;
        room = { doc: seeded, conns: [], unsaved: false };
        this.rooms.set(pageId, room);
      }
      const conn: Conn = {
        id: randomBytes(9).toString("base64url"),
        name: input.name,
        ...(input.by ? { by: input.by } : {}),
        viewer,
        caret: null,
        onUpdate: () => {},
        onWriters: () => {},
        onError: () => {},
        onClose: () => {},
      };
      room.conns.push(conn);
      const joined = this.expose(pageId, conn, encodeStateAsUpdate(room.doc));
      this.tell(room);
      return { ok: true as const, joined };
    });
  }

  private expose(pageId: string, conn: Conn, state: Uint8Array): PageSessionJoin {
    return {
      id: conn.id,
      name: conn.name,
      state,
      writers: this.writerList(this.rooms.get(pageId)!),
      push: (update) => {
        const copy = Uint8Array.from(update);
        return this.enqueue(pageId, () => this.incoming(pageId, conn, copy)).then(() => undefined);
      },
      move: (caret) => this.enqueue(pageId, () => this.caret(pageId, conn, caret)).then(() => undefined),
      leave: () => this.enqueue(pageId, () => this.disconnect(pageId, conn)).then(() => undefined),
      listen: (handlers) => {
        conn.onUpdate = handlers.update;
        conn.onWriters = handlers.writers;
        conn.onError = handlers.error;
        conn.onClose = handlers.close;
      },
    };
  }

  private incoming(pageId: string, conn: Conn, update: Uint8Array): void {
    const room = this.rooms.get(pageId);
    if (!room || !room.conns.includes(conn)) return;
    const page = this.deps.pages.get(pageId);
    if (!page) return;
    // removed between the send and this turn: the update is dropped, so
    // nothing of theirs is written after the removal
    if (!pageMayEdit(page, conn.viewer)) return this.expel(pageId, room, [conn]);
    const error = this.apply(page, room, update);
    if (error) {
      conn.onError(error);
      return;
    }
    for (const other of room.conns) if (other !== conn) other.onUpdate(update);
  }

  private caret(pageId: string, conn: Conn, caret: PageCaret | null): void {
    const room = this.rooms.get(pageId);
    if (!room || !room.conns.includes(conn)) return;
    if (caret === null) {
      conn.caret = null;
      this.tell(room);
      return;
    }
    const length = room.doc.getText(PAGE_SESSION_TEXT).length;
    if (!Number.isInteger(caret.anchor) || !Number.isInteger(caret.head)) return;
    if (caret.anchor < 0 || caret.head < 0 || caret.anchor > length || caret.head > length) return;
    conn.caret = { anchor: caret.anchor, head: caret.head };
    this.tell(room);
  }

  private disconnect(pageId: string, conn: Conn): void {
    const room = this.rooms.get(pageId);
    if (!room) return;
    const index = room.conns.indexOf(conn);
    if (index < 0) return;
    room.conns.splice(index, 1);
    if (room.conns.length > 0) {
      this.tell(room);
      return;
    }
    this.file(pageId, room, conn.by);
  }

  /** These connections leave the room now. The text stays for the people
   * who remain; when the room empties it is filed like a last leave. */
  private expel(pageId: string, room: Room, gone: readonly Conn[]): void {
    if (!gone.length) return;
    for (const conn of gone) {
      room.conns.splice(room.conns.indexOf(conn), 1);
      conn.onError({ code: "access_lost", error: "You can no longer write in this page." });
      conn.onClose();
    }
    if (room.conns.length > 0) this.tell(room);
    else this.file(pageId, room);
  }

  /** The Page's room: the one in memory, or the live files a previous run
   * left, loaded with nobody connected (a log that holds updates is text
   * no version has yet). Null when the Page has no live document. */
  private idle(pageId: string): Room | "broken" | null {
    const open = this.rooms.get(pageId);
    if (open) return open;
    const loaded = this.read(pageId);
    if (!loaded || loaded === "broken") return loaded;
    const room: Room = { doc: loaded.doc, conns: [], unsaved: loaded.unsaved };
    this.rooms.set(pageId, room);
    return room;
  }

  private seed(page: PageRecord): Doc | PageError {
    const latest = page.versions.at(-1);
    const content = latest ? this.deps.pages.content(page.id, latest.n) : null;
    if (!latest || content === null) return refuse(404, "no_version", "This version does not exist.");
    const doc = new Doc();
    doc.getText(PAGE_SESSION_TEXT).insert(0, content);
    const state = encodeStateAsUpdate(doc);
    const full = this.deps.pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: state.byteLength });
    if (full) {
      doc.destroy();
      return full;
    }
    try {
      this.writeSnapshot(page.id, state);
      this.writeLog(page.id, Buffer.alloc(0));
    } catch {
      doc.destroy();
      return refuse(409, "live_persist", PERSIST);
    }
    return doc;
  }

  private apply(page: PageRecord, room: Room, update: Uint8Array): PageError | null {
    if (update.byteLength < 1) return refuse(400, "bad_update", "The update could not be applied.");
    if (update.byteLength > PAGE_LIMITS.contentBytes) return refuse(400, "too_large", TOO_LARGE);
    const trial = new Doc();
    try {
      applyUpdate(trial, encodeStateAsUpdate(room.doc));
      applyUpdate(trial, update);
    } catch {
      trial.destroy();
      return refuse(400, "bad_update", "The update could not be applied.");
    }
    const text = trial.getText(PAGE_SESSION_TEXT).toString();
    trial.destroy();
    if (Buffer.byteLength(text) > PAGE_LIMITS.contentBytes) return refuse(400, "too_large", TOO_LARGE);
    const full = this.deps.pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: 4 + update.byteLength });
    if (full) return full;
    try { this.append(page.id, update); } catch { return refuse(409, "live_persist", PERSIST); }
    applyUpdate(room.doc, update);
    room.unsaved = true;
    return null;
  }

  /** checkpoint(), answered instead of thrown and said once on the server:
   * a version that could not be filed leaves the text in the live files. */
  private file(pageId: string, room: Room, by?: string): PageError | null {
    let refused: PageError | null;
    try { refused = this.checkpoint(pageId, room, by); } catch { refused = refuse(409, "live_persist", PERSIST); }
    if (refused) console.warn(`[pages] the live text of page ${pageId} was not filed as a version (${refused.code}); it stays in its live document`);
    return refused;
  }

  /** Unsaved text becomes the next version through edit, held for the
   * Page's person; the version files are not rewritten in place. The
   * refusal of that edit is returned and the log keeps the text. */
  private checkpoint(pageId: string, room: Room, by?: string): PageError | null {
    const page = this.deps.pages.get(pageId);
    if (!page) return null;
    const latest = page.versions.at(-1);
    if (!latest) return null;
    const stored = this.deps.pages.content(pageId, latest.n);
    const text = room.doc.getText(PAGE_SESSION_TEXT).toString();
    const clean = this.deps.redact ? this.deps.redact(text) : text;
    if (stored !== null && clean === stored) {
      room.unsaved = false;
      this.compact(page, room);
      return null;
    }
    if (!room.unsaved && stored !== null) {
      // nothing was typed since this document's last version: a later
      // version (a bot's) is the text now. With nobody connected the copy
      // goes, and the next writer starts from that version.
      if (room.conns.length === 0) this.drop(pageId);
      return null;
    }
    const edited = this.deps.pages.edit(pageId, { kind: latest.kind, content: clean, hold: true, ...(by ? { by } : {}) });
    if (!edited.ok) return edited;
    room.unsaved = false;
    if (clean !== text) {
      const doc = new Doc();
      doc.getText(PAGE_SESSION_TEXT).insert(0, clean);
      room.doc.destroy();
      room.doc = doc;
    }
    this.compact(this.deps.pages.get(pageId) ?? page, room);
    return null;
  }

  private compact(page: PageRecord, room: Room): void {
    const state = encodeStateAsUpdate(room.doc);
    const growth = state.byteLength - this.bytes(page.id);
    if (growth > 0) {
      const full = this.deps.pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: growth });
      if (full) return;
    }
    try {
      this.writeSnapshot(page.id, state);
      this.writeLog(page.id, Buffer.alloc(0));
    } catch { /* the previous snapshot and log still load */ }
  }

  private read(pageId: string): { doc: Doc; unsaved: boolean } | "broken" | null {
    const folder = this.folder(pageId);
    let snapshot: Buffer | null = null;
    let log: Buffer | null = null;
    try {
      if (existsSync(join(folder, "snapshot"))) snapshot = readFileSync(join(folder, "snapshot"));
      if (existsSync(join(folder, "log"))) log = readFileSync(join(folder, "log"));
    } catch {
      return "broken";
    }
    if ((!snapshot || snapshot.length === 0) && (!log || log.length === 0)) return null;
    if (!snapshot || snapshot.length === 0) return "broken";
    try {
      const doc = new Doc();
      applyUpdate(doc, snapshot);
      const records = log && log.length ? this.records(log) : [];
      if (!records) {
        doc.destroy();
        return "broken";
      }
      for (const record of records) applyUpdate(doc, record);
      // a checkpoint empties the log: what it holds was typed after it
      return { doc, unsaved: records.length > 0 };
    } catch {
      return "broken";
    }
  }

  /** Complete records. A short tail is a write that did not finish, so it is
   * not an update. A wild length is a log this process cannot trust. */
  private records(log: Buffer): Uint8Array[] | null {
    const records: Uint8Array[] = [];
    let offset = 0;
    while (offset + 4 <= log.length) {
      const length = log.readUInt32BE(offset);
      if (length < 1 || length > PAGE_LIMITS.contentBytes) return null;
      const start = offset + 4;
      if (start + length > log.length) break;
      records.push(log.subarray(start, start + length));
      offset = start + length;
    }
    return records;
  }

  private drop(pageId: string): void {
    const room = this.rooms.get(pageId);
    if (room) {
      room.doc.destroy();
      this.rooms.delete(pageId);
    }
    rmSync(this.folder(pageId), { recursive: true, force: true });
  }

  private folder(pageId: string): string {
    return join(this.root, pageId, "live");
  }

  private writeSnapshot(pageId: string, state: Uint8Array): void {
    const folder = this.folder(pageId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileAtomic(join(folder, "snapshot"), state, { mode: 0o600 });
  }

  private writeLog(pageId: string, data: Buffer): void {
    const folder = this.folder(pageId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileAtomic(join(folder, "log"), data, { mode: 0o600 });
  }

  private append(pageId: string, update: Uint8Array): void {
    const folder = this.folder(pageId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const header = Buffer.alloc(4);
    header.writeUInt32BE(update.byteLength, 0);
    const fd = openSync(join(folder, "log"), "a", 0o600);
    try {
      writeFileSync(fd, Buffer.concat([header, Buffer.from(update)]));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private writerList(room: Room): PageSessionWriter[] {
    return room.conns.map((conn) => ({ id: conn.id, name: conn.name, caret: conn.caret }));
  }

  private tell(room: Room): void {
    const writers = this.writerList(room);
    for (const conn of room.conns) conn.onWriters(writers);
  }

  private enqueue<T>(pageId: string, work: () => T): Promise<T> {
    this.waiting.set(pageId, (this.waiting.get(pageId) ?? 0) + 1);
    const turn = () => {
      const left = (this.waiting.get(pageId) ?? 1) - 1;
      if (left > 0) this.waiting.set(pageId, left);
      else this.waiting.delete(pageId);
      return work();
    };
    const previous = this.tails.get(pageId) ?? Promise.resolve();
    const run = previous.then(turn, turn);
    this.tails.set(pageId, run.then(() => undefined, () => undefined));
    return run;
  }
}
