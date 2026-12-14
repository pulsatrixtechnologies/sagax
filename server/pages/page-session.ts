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
// The log's bytes count in pageRoom through bytes(). An update that would
// pass the cap is refused and the text already stored stays. A failed disk
// write is not acknowledged. An unreadable log refuses the session; the
// Page's person clears only the live files and the versions keep serving.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyUpdate, Doc, encodeStateAsUpdate, type Transaction } from "yjs";

import { writeFileAtomic } from "../atomic.ts";
import { invertUpdate } from "./page-session-updates.ts";
import { pageMayEdit, pageOwnedBy, type PageViewer } from "./published-page-access.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import type { PageError, PageRecord, PublishedPages } from "./published-pages.ts";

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
  /** A checkpoint that files the text could not be kept: the route's own
   * settlement answers with it instead of dropping it quietly. */
  onCheckpointRefused?(error: PageError): void;
}

const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;
const LIVE_SESSION = "This page is being written. Save again when that session has closed.";
const UNREADABLE = "The live document could not be read. Its person can clear it and save again.";
const PERSIST = "The live document could not be saved. The last saved text is unchanged.";
const TOO_LARGE = `content: at most ${PAGE_LIMITS.contentBytes / 1024} KB.`;

function refuse(status: PageError["status"], code: string, error: string): PageError {
  return { ok: false, status, code, error };
}

interface Conn {
  id: string;
  name: string;
  by?: string;
  /** The reader this connection joined as: what pageMayEdit reads again. */
  viewer: PageViewer;
  caret: PageCaret | null;
  onUpdate: (update: Uint8Array) => void;
  onWriters: (writers: PageSessionWriter[]) => void;
  onError: (error: { code: string; error: string }) => void;
  onClose: () => void;
}

interface Room {
  doc: Doc;
  conns: Conn[];
}

/** Live documents for every Page in one content directory. */
export class PageSessions {
  private readonly rooms = new Map<string, Room>();
  private readonly tails = new Map<string, Promise<unknown>>();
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

  /** A bot's proposal or a self-refresh while people write: the live text
   * becomes one more version (it is what they are writing), the sockets
   * stay open, and the published version waits for the person's action.
   * The version the registry files for the bot is kept: the settlement
   * finds the live text equal to the latest version and files nothing new. */
  settleWriting(pageId: string): Promise<void> {
    if (!PAGE_ID.test(pageId)) return Promise.resolve();
    return this.enqueue(pageId, () => {
      const room = this.rooms.get(pageId);
      if (!room || room.conns.length === 0) return;
      this.tryCheckpoint(pageId, room);
    }).then(() => undefined);
  }

  /** An editor was taken off the Page's list (or the list changed): every
   * connection of a person who may no longer edit settles and closes at
   * once; the people who stay keep writing. */
  refreshAccess(pageId: string): void {
    if (!PAGE_ID.test(pageId)) return;
    void this.enqueue(pageId, () => {
      const room = this.rooms.get(pageId);
      const page = this.deps.pages.get(pageId);
      if (!room || !page) return;
      const gone = room.conns.filter((conn) => !this.mayEdit(page, conn.viewer));
      if (!gone.length) return;
      for (const conn of gone) this.withdraw(room, conn);
      if (!room.conns.length) this.tryCheckpoint(pageId, room);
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
   * so the live document must not keep the previous one. The edit rights are
   * checked again in the queue, on the record this turn reads: an editor
   * removed while the request's body was being read does not commit over
   * the text the removal just filed (review of #7910, finding 2). */
  commitAlone<T extends { ok: true } | PageError>(pageId: string, edit: (page: PageRecord) => T, viewer?: PageViewer): Promise<T | PageError> {
    return this.enqueue(pageId, () => {
      if (this.openCount(pageId) > 0) return refuse(409, "live_session", LIVE_SESSION);
      const page = this.deps.pages.get(pageId);
      if (!page) return refuse(404, "not_found", "This page does not exist.");
      if (viewer !== undefined && !this.mayEdit(page, viewer)) return refuse(404, "not_found", "This page does not exist.");
      const result = edit(page);
      if (result.ok) this.drop(pageId);
      return result;
    });
  }

  /** Revoke and delete go through here: when the live text differs from the
   * latest version it becomes one more version through edit, then the sockets
   * close. The caller's own step takes the live files and memory next. A
   * failed snapshot does not stop the revoke or the delete; the text stays on
   * disk. */
  snapshotAndClose(pageId: string, by?: string): Promise<void> {
    return this.enqueue(pageId, () => {
      // a text left on disk with nobody connected (a removal that closed
      // the room) is filed first, so a revoke or a delete settles everything
      this.dropUnwritten(pageId);
      const room = this.rooms.get(pageId);
      if (!room) return;
      // a refused update the room still holds stays in the log until the
      // next writer reconnects; a settlement files what is on disk
      this.tryCheckpoint(pageId, room, by);
      const conns = room.conns.splice(0);
      for (const conn of conns) conn.onClose();
    });
  }

  /** Open one connection. The caller already decided this person may edit. */
  join(pageId: string, input: { name: string; by?: string; viewer?: PageViewer }): Promise<{ ok: true; joined: PageSessionJoin } | PageError> {
    return this.enqueue(pageId, () => {
      if (!PAGE_ID.test(pageId)) return refuse(404, "not_found", "This page does not exist.");
      let page = this.deps.pages.get(pageId);
      if (!page) return refuse(404, "not_found", "This page does not exist.");
      let room = this.rooms.get(pageId);
      // a text left on disk with nobody connected (a removal that closed
      // the room) is kept first: nothing of the removed person is lost here
      this.dropUnwritten(pageId);
      if (!this.rooms.has(pageId)) {
        const opened = this.openRoom(page);
        if ("ok" in opened) return opened;
        room = opened;
        this.rooms.set(pageId, room);
      } else {
        room = this.rooms.get(pageId)!;
      }
      // membership again here, in the queue, on the record the kept text
      // was read against: a join that waited behind a removal of its person
      // does not land after it
      page = this.deps.pages.get(pageId)!;
      const viewer = input.viewer ?? (input.by ? { principalId: input.by, computerOwner: false } : { computerOwner: true });
      if (!this.mayEdit(page, viewer)) return refuse(404, "not_found", "This page does not exist.");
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
    // removed between the send and this turn of the queue: the update is
    // dropped, nothing of theirs is written after the removal
    if (!this.mayEdit(page, conn.viewer)) {
      this.withdraw(room, conn);
      return;
    }
    const error = this.apply(pageId, page, room, update);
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
    this.tryCheckpoint(pageId, room, conn.by);
  }

  /** A text left on disk while nobody was connected becomes one more
   * version, like the last writer's leaving (a removal that closed the
   * room, a save refused after a restart). */
  private dropUnwritten(pageId: string): void {
    const room = this.rooms.get(pageId);
    if (room && room.conns.length === 0) {
      this.tryCheckpoint(pageId, room);
      return;
    }
    if (room) return;
    const page = this.deps.pages.get(pageId);
    const loaded = this.read(pageId);
    if (loaded === "broken") return;
    const latest = page?.versions.at(-1);
    const stored = page && latest ? this.deps.pages.content(pageId, latest.n) : null;
    const text = loaded ? loaded.getText(PAGE_SESSION_TEXT).toString() : null;
    const clean = text !== null && this.deps.redact ? this.deps.redact(text) : text;
    const same = text !== null && stored !== null && (clean ?? text) === stored;
    if (!loaded || text === null || !page || !latest || same) {
      loaded?.destroy();
      return;
    }
    const edited = this.deps.pages.edit(pageId, { kind: latest.kind, content: clean ?? text });
    // a cap the log passed or a refused edit: the text stays on disk, and
    // the next attempt hears about it instead of losing it quietly
    if (!edited.ok) this.deps.onCheckpointRefused?.(edited);
    if (clean !== text) {
      const doc = new Doc();
      doc.getText(PAGE_SESSION_TEXT).insert(0, clean!);
      loaded.destroy();
      return;
    }
    loaded.destroy();
    this.compact(page, { doc: loaded, conns: [] });
  }

  private mayEdit(page: PageRecord, viewer: PageViewer): boolean {
    return pageMayEdit(page, viewer) || pageOwnedBy(page, viewer);
  }

  /** A person who may no longer write leaves the room at once: their update
   * in flight is dropped (the document keeps what was already merged), and
   * their connection closes. Their text stays for the people who remain;
   * when the room empties it becomes one more version as it does when the
   * last writer leaves of their own. */
  private withdraw(room: Room, conn: Conn): void {
    const index = room.conns.indexOf(conn);
    if (index < 0) return;
    room.conns.splice(index, 1);
    if (room.conns.length > 0) this.tell(room);
    conn.onError({ code: "access_lost", error: "This person no longer writes in this page." });
    conn.onClose();
  }

  private openRoom(page: PageRecord): Room | PageError {
    const loaded = this.read(page.id);
    if (loaded === "broken") return refuse(409, "live_unreadable", UNREADABLE);
    if (loaded) return { doc: loaded, conns: [] };
    const seeded = this.seed(page);
    if ("ok" in seeded) return seeded;
    return { doc: seeded, conns: [] };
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

  private apply(pageId: string, page: PageRecord, room: Room, update: Uint8Array): PageError | null {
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
    // the document first, like a save that is only stored once it is valid:
    // an update the merged document cannot take is refused, and its log
    // record (the last, already written) is cut again, so a replay of it
    // after a restart replays into nothing
    const cut = this.logBytes(page.id);
    // the cap counts the log records too: 4 (the record's header) plus the
    // update's own size. The bytes a previous record loses are counted with
    // it, so a replacement never counts the same bytes twice
    const full = this.deps.pages.room({ pageId: page.id, ownerId: page.ownerId, botId: page.botId, bytes: 4 + update.byteLength });
    if (full) return full;
    // the merged transaction is observed while it runs: an update applied
    // inside it (a bot's write, in the same turn of the queue) is undone
    // from this document, so the live document keeps the text being typed
    const before = encodeStateAsUpdate(room.doc);
    let merged = false;
    const observe = (transaction: Transaction, doc: Doc) => {
      if (merged || transaction.origin !== pageId || !transaction.local) return;
      merged = true;
      try { applyUpdate(doc, update); } finally { merged = false; }
    };
    room.doc.on("afterTransaction", observe);
    try {
      applyUpdate(room.doc, update);
    } catch {
      room.doc.off("afterTransaction", observe);
      this.truncate(page.id, cut);
      return refuse(400, "bad_update", "The update could not be applied.");
    }
    room.doc.off("afterTransaction", observe);
    try { this.append(page.id, update); } catch {
      this.truncate(page.id, cut);
      // the refusal undoes the merge as well: an update the log could not
      // keep is not acknowledged, and the document stays what the log holds
      const back = new Doc();
      applyUpdate(back, before);
      applyUpdate(back, invertUpdate(update, before));
      room.doc.destroy();
      room.doc = back;
      return refuse(409, "live_persist", PERSIST);
    }
    return null;
  }

  private logBytes(pageId: string): number {
    try { return statSync(join(this.folder(pageId), "log")).size; } catch { return 0; }
  }

  /** Cut the log back to `bytes`: an update cut from the document is cut
   * from the log with it. Best effort; a failed cut is a record the next
   * read replays into nothing.
   *
   * The write goes through the same durable atomic replace as the snapshot
   * (writeFileAtomic): a log left behind is a record a replay would bring
   * back into the document even after the refusal cut it out. */
  private truncate(pageId: string, bytes: number): void {
    try {
      let log: Buffer;
      try {
        log = readFileSync(join(this.folder(pageId), "log"));
      } catch {
        log = Buffer.alloc(0);
      }
      const cut = bytes === 0 ? Buffer.alloc(0) : log.subarray(0, Math.min(bytes, log.length));
      this.writeLog(pageId, Buffer.from(cut));
    } catch { /* the previous log still loads */ }
  }

  /** checkpoint() with a failure kept out of the caller: the log on disk
   * keeps the text, and onCheckpointRefused heard about a refused one. */
  private tryCheckpoint(pageId: string, room: Room, by?: string): void {
    try { this.checkpoint(pageId, room, by); } catch { /* the log still has the text */ }
  }

  /** The last connection left. A different text becomes the next version
   * through edit; the version files are not rewritten in place. */
  private checkpoint(pageId: string, room: Room, by?: string): void {
    const page = this.deps.pages.get(pageId);
    if (!page) return;
    const latest = page.versions.at(-1);
    if (!latest) return;
    const stored = this.deps.pages.content(pageId, latest.n);
    const text = room.doc.getText(PAGE_SESSION_TEXT).toString();
    const clean = this.deps.redact ? this.deps.redact(text) : text;
    if (stored !== null && clean === stored) {
      this.compact(page, room);
      return;
    }
    const edited = this.deps.pages.edit(pageId, { kind: latest.kind, content: clean, ...(by ? { by } : {}) });
    // a cap the log passed or a refused edit: the text stays in the log, and
    // the settlement that was asked for is refused, so it is not lost quietly
    if (!edited.ok) this.deps.onCheckpointRefused?.(edited);
    if (clean !== text) {
      const doc = new Doc();
      doc.getText(PAGE_SESSION_TEXT).insert(0, clean);
      room.doc.destroy();
      room.doc = doc;
    }
    this.compact(this.deps.pages.get(pageId) ?? page, room);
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

  private read(pageId: string): Doc | "broken" | null {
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
      if (log && log.length) {
        const records = this.records(log);
        if (!records) {
          doc.destroy();
          return "broken";
        }
        for (const record of records) applyUpdate(doc, record);
      }
      return doc;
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
    const previous = this.tails.get(pageId) ?? Promise.resolve();
    const run = previous.then(work, work);
    this.tails.set(pageId, run.then(() => undefined, () => undefined));
    return run;
  }
}
