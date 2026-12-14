// The registry's index file (published-pages.json): read it only when it
// changed, and trust what this process last wrote whatever its stamp (two
// writes within the same millisecond can leave the stamp of an older read).
// Out of server/pages/published-pages.ts so that file stays under its size
// pin (review of #7910). Pure of the class: the registry owns the cache and
// passes its file in.
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

import type { PageRecord, PageVersionRecord } from "./page-record-types.ts";
import type { PageThumbnails } from "./page-thumbnails.ts";

import { sanitizePageLook, type PageLook } from "../../src/lib/page-look.ts";
import { storedPagesPolicy, type StoredPagesPolicy } from "./pages-policy.ts";

type PageActionConsent = NonNullable<PageVersionRecord["actionConsent"]>;

const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** What a Page's live document owes the registry's writes (page-session.ts's
 * PageSessions): the snapshot-and-close a revoke or a delete runs first.
 * Structural, so the registry keeps no import of the session module. */
export interface PageLiveSettle {
  snapshotAndClose(pageId: string, by?: string): Promise<void>;
  /** Called after the editors list changed (page-session.ts): a person who
   * may no longer write leaves the live room at once. */
  refreshAccess?(pageId: string): void;
  /** A bot's version landed while people write (page-session.ts): the live
   * text becomes one more version; the room stays open. Resolves once the
   * settlement has run. */
  settleWriting?(pageId: string): Promise<void>;
  /** How many connections a Page's live document has open. */
  openCount?(pageId: string): number;
}

export interface IndexStamp {
  mtimeMs: number;
  size: number;
}

/** The index as this process last wrote it: the next read trusts it. */
export interface IndexWritten {
  pages: PageRecord[];
  policy: StoredPagesPolicy;
  stamp: IndexStamp;
}

/** The index, read again only when the file changed. `unreadable` is the
 * registry's own report (an unreadable index is never an empty one, and the
 * failure is not cached so repairing the file lets the next read try). */
export class PublishedPagesIndex {
  private cached: { stamp: IndexStamp; pages: PageRecord[]; policy: StoredPagesPolicy } | null = null;
  private written: IndexWritten | null = null;

  private readonly file: string;
  private readonly unreadable: () => never;

  constructor(file: string, unreadable: () => never) {
    this.file = file;
    this.unreadable = unreadable;
  }

  load(): PageRecord[] {
    const stat = this.stat();
    if (!stat) {
      this.cached = null;
      this.written = null;
      return [];
    }
    if (this.written && this.written.stamp.mtimeMs === stat.mtimeMs && this.written.stamp.size === stat.size) {
      this.cached = { stamp: stat, pages: structuredClone(this.written.pages), policy: this.written.policy };
      return this.cached.pages;
    }
    if (this.cached && this.cached.stamp.mtimeMs === stat.mtimeMs && this.cached.stamp.size === stat.size) return this.cached.pages;
    const { pages, policy } = this.parse();
    this.cached = { stamp: stat, pages, policy };
    return pages;
  }

  /** The stored policy of the last read index. */
  policy(): StoredPagesPolicy {
    const stat = this.stat();
    if (stat) this.load();
    return this.cached?.policy ?? {};
  }

  /** The index as this process last wrote it, with its stamp. */
  note(pages: PageRecord[], policy: StoredPagesPolicy): void {
    this.written = { pages, policy, stamp: this.stat() ?? { mtimeMs: -1, size: -1 } };
    this.cached = null;
  }

  /** The file's stamp; null when there is no file. */
  private stat(): IndexStamp | null {
    try {
      const stat = statSync(this.file);
      return { mtimeMs: stat.mtimeMs, size: stat.size };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.unreadable();
      return null;
    }
  }

  private parse(): { pages: PageRecord[]; policy: StoredPagesPolicy } {
    let pages: PageRecord[] = [];
    let policy: StoredPagesPolicy = {};
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (!isRecord(raw) || raw.version !== 2 || !Array.isArray(raw.pages)) throw new Error("invalid index");
      pages = raw.pages.filter((page): page is PageRecord => isRecord(page) && typeof page.id === "string" && PAGE_ID.test(page.id) && Array.isArray(page.versions));
      if (pages.length !== raw.pages.length || (raw.policy !== undefined && !isRecord(raw.policy))) throw new Error("invalid index");
      policy = storedPagesPolicy(raw.policy);
    } catch {
      this.unreadable();
    }
    return { pages, policy };
  }
}

/** The person looks file, read once: an unreadable file is the registry's
 * refusal (the caller reports it); a missing one reads as empty. */
export function readLooks(file: string): Record<string, PageLook> {
  const out: Record<string, PageLook> = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.looks)) throw new Error("invalid looks");
    for (const [key, value] of Object.entries(raw.looks)) {
      const look = sanitizePageLook(value);
      if (!look) throw new Error("invalid look");
      out[key] = look;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return out;
}

/** Settle a Page's live document after a write, in the session's queue.
 * A failure never turns the saved write into an error. */
export function settleWritingLive(live: PageLiveSettle | undefined, pageId: string): void {
  try { live?.settleWriting?.(pageId); } catch { /* the room keeps writing */ }
}

/** Tell the live document the editors list changed: every connection of a
 * person who may no longer edit closes at once. */
export function refreshAccessLive(live: PageLiveSettle | undefined, pageId: string): void {
  try { live?.refreshAccess?.(pageId); } catch { /* the update drops on its own */ }
}

/** The file of one version's content. */
function contentFile(contentDir: string, pageId: string, n: number): string {
  return join(contentDir, pageId, String(n));
}

/** The version files: written and dropped, the cache of what was read
 * forgotten through the registry's own callback. */
export class PageContent {
  private readonly dir: string;
  private readonly thumbnails: () => PageThumbnails;

  constructor(dir: string, thumbnails: () => PageThumbnails) {
    this.dir = dir;
    this.thumbnails = thumbnails;
  }

  write(pageId: string, n: number, content: string): void {
    mkdirSync(join(this.dir, pageId), { recursive: true, mode: 0o700 });
    writeFileAtomic(contentFile(this.dir, pageId, n), content, { mode: 0o600 });
  }

  /** One version's text; null when its file is not there. */
  read(pageId: string, n: number): string | null {
    try {
      return readFileSync(contentFile(this.dir, pageId, n), "utf8");
    } catch {
      return null;
    }
  }

  remove(pageId: string, n: number | undefined, forget: (key: string) => void): void {
    if (n === undefined) {
      rmSync(join(this.dir, pageId), { recursive: true, force: true });
      return;
    }
    rmSync(contentFile(this.dir, pageId, n), { force: true });
    forget(`${pageId}:${n}`);
    this.thumbnails().drop(pageId, n);
  }
}

/** File one proposed version on its page: history, and the keepUpdated
 * replacement when the page is published and set to stay current. The
 * caller saves the index. Pure of the class; the personal-data note is the
 * registry's, called through. */
export function fileProposedVersion(
  page: PageRecord,
  version: PageVersionRecord,
  n: number,
  now: number,
  context: { inherited?: PageActionConsent | undefined; keep: boolean; notePersonalData(numbers: ReadonlyArray<number | null>): void },
): void {
  if (!context.keep) return;
  if (context.inherited) version.actionConsent = context.inherited;
  const outgoing = page.versions.find((entry) => entry.state === "published" && entry.n !== version.n);
  for (const entry of page.versions) if (entry.state === "published" && entry.n !== version.n) entry.state = "proposed";
  version.state = "published";
  page.currentVersion = version.n;
  page.history.push({ at: now, action: "keep", version: n });
  context.notePersonalData([outgoing?.n ?? null, version.n]);
}
