// Pages that refresh themselves (M-20261210-003, D-20261209-036): one model,
// the page. A page a bot makes with a source is a record of the page
// registry (published-pages.json and its version files), under an `art_`
// id, private to its person: a draft, never published by this path, with no
// link. What it re-runs is the page's own field (`selfRefresh`), its pin is
// the page's pin, its window is the page's window.
//
// This module answers the artifact store's interface (server/artifacts/
// artifacts.ts ArtifactStore) over that registry, so every caller that
// spoke to the artifact store (the refresher, the routes of older clients,
// the chat card, the stills, the bot's tools) now reads and writes pages,
// with the same rules: the field changes, the run result and the pause
// after failures are the artifact store's own functions (applyArtifactFields,
// artifactAfterRun, artifactResumed).
//
// Kept beside the index, in page-sources.json (0600): each page's counter
// (rev), its last run and its last data, and the data each earlier version
// had. A run's result is not worth an fsync, as before; a change of the bot
// or the person is.
import { randomBytes } from "node:crypto";

import { writeFileAtomic } from "../atomic.ts";
import { ContentErased, readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { artifactAfterRun, artifactResumed, applyArtifactFields, type ArtifactRemoval, type ArtifactResult, type ArtifactRun, type ArtifactStore } from "../artifacts/artifacts.ts";
import { ARTIFACT_VERSION_CAP, artifactDocument, type ArtifactVersion, type ArtifactVersionMark } from "../artifacts/artifact-versions.ts";
import { pageSourceDigest } from "./page-source.ts";
import type { PageRecord, PageVersionRecord } from "./page-record-types.ts";
import { pageDataChanged, pageVersionChanged, type PageChangedFrame } from "../../shared/page-changed.ts";
import {
  ARTIFACTS_FRAME, parseArtifactFields,
  type Artifact, type ArtifactRefresh, type ArtifactsFrame,
} from "../../shared/artifacts.ts";

/** What this store needs of the page registry (server/pages/published-pages.ts). */
export interface PageSourceRegistry {
  get(id: string): PageRecord | null;
  list(ownerId: undefined): PageRecord[];
  content(pageId: string, n: number): string | null;
  /** The registry's one ordered delete: a live document is settled first
   * (a promise then), and with none the page goes in the same turn. True
   * when the page is gone, false when there was none, or why it stays. */
  drop(id: string, by?: string): ArtifactRemoval | Promise<ArtifactRemoval>;
  onRemoved(listener: (pageId: string) => void): void;
  change<T>(work: (pages: PageRecord[], write: (id: string, n: number, content: string | null) => void) => T): T;
  /** The one cap of pages (page-room.ts, D-20261210-034): null when there is room. */
  room(input: { pageId?: string; ownerId?: string; botId: string; bytes: number }): { status: 400 | 404 | 409; error: string } | null;
}

type Data = { at: number; value: unknown };
interface Kept {
  rev: number;
  refresh: ArtifactRefresh;
  data?: Data;
  /** The data an earlier version had, by its number. */
  versions?: Record<string, Data>;
}

/** Only a missing sidecar starts empty. A refused read must stop writers. */
export function readPageSourceSidecar(file: string): Record<string, Kept> {
  try {
    const parsed = JSON.parse(readAtRestTextSync(file)) as { pages?: Record<string, Kept> } | null;
    if (!parsed?.pages || typeof parsed.pages !== "object" || Array.isArray(parsed.pages)) {
      throw new Error("Invalid page source index.");
    }
    for (const entry of Object.values(parsed.pages)) {
      if (!entry || typeof entry.rev !== "number" || !entry.refresh || typeof entry.refresh !== "object") {
        throw new Error("Invalid page source entry.");
      }
      entry.refresh.failures = Number(entry.refresh.failures) || 0;
    }
    return parsed.pages;
  } catch (error) {
    if (!(error instanceof ContentErased) && (error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/** Earlier documents kept, plus the live one: the artifact store's own count. */
export const PAGE_SOURCE_VERSIONS = ARTIFACT_VERSION_CAP + 1;

const NO_SUCH = "No page with that id for this bot.";
const IDLE: ArtifactRefresh = { state: "idle", failures: 0 };

export function newSourcePageId(): string {
  return `art_${randomBytes(9).toString("base64url")}`;
}

/** A page that refreshes itself, as opposed to every other page. Pure. */
export function refreshesItself(page: Pick<PageRecord, "selfRefresh">): boolean {
  return page.selfRefresh !== undefined;
}

/** The page's own fields for a pin and a window, from an artifact's. Pure. */
export function pageWindowOf(artifact: Pick<Artifact, "popped" | "bounds">): PageRecord["window"] | undefined {
  if (!artifact.popped && !artifact.bounds) return undefined;
  return { ...(artifact.popped ? { open: true as const } : {}), ...(artifact.bounds ? { bounds: { ...artifact.bounds } } : {}) };
}

/** A version of a page that refreshes itself. Pure. */
export function sourcePageVersion(n: number, artifact: Pick<Artifact, "title" | "html" | "botId" | "source" | "intervalSeconds">, at: number): PageVersionRecord {
  const { bytes, sha256 } = pageSourceDigest(artifact.html);
  const selfRefresh = artifact.source ? { source: artifact.source, ...(artifact.intervalSeconds ? { intervalSeconds: artifact.intervalSeconds } : {}) } : undefined;
  return { n, kind: "html", title: artifact.title, bytes, sha256, createdAt: at, state: "proposed", botId: artifact.botId, ...(selfRefresh ? { selfRefresh } : {}) };
}

/** The page record of a page that refreshes itself, private to its person,
 * a draft with no link. Its versions come separately. Pure. */
export function sourcePageRecord(artifact: Omit<Artifact, "html" | "data" | "refresh" | "rev">, versions: PageVersionRecord[]): PageRecord {
  const window = pageWindowOf(artifact);
  return {
    id: artifact.id,
    ...(artifact.ownerPrincipalId ? { ownerId: artifact.ownerPrincipalId } : {}),
    botId: artifact.botId,
    threadId: artifact.threadId ?? "",
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    status: "draft",
    access: "private",
    expiresAt: null,
    currentVersion: null,
    versions,
    history: versions.map((version) => ({ at: version.createdAt, action: "propose" as const, version: version.n })),
    audience: { kind: "person" },
    pinned: artifact.favorite,
    keepUpdated: false,
    selfRefresh: { ...(artifact.source ? { source: artifact.source } : {}), ...(artifact.intervalSeconds ? { intervalSeconds: artifact.intervalSeconds } : {}) },
    ...(window ? { window } : {}),
  };
}

export function createPageSourceStore(options: {
  pages: PageSourceRegistry;
  /** page-sources.json */
  file: string;
  now?: () => number;
  onChange?: (frame: ArtifactsFrame) => void;
  /** The page's open readers follow it (shared/page-changed.ts, D-20261211-001
   * and -002): new data after a run, a new version after a new document. */
  onPageChanged?: (frame: PageChangedFrame) => void;
}): ArtifactStore {
  const { pages } = options;
  const now = options.now ?? Date.now;
  const kept = new Map(Object.entries(readPageSourceSidecar(options.file)));
  const save = (durable = true) => {
    writeFileAtomic(options.file, JSON.stringify({ version: 1, pages: Object.fromEntries(kept) }), { mode: 0o600, durable });
  };
  pages.onRemoved((id) => {
    if (kept.delete(id)) save();
  });
  /** Delete a page through the registry's ordered delete. `then` runs once
   * the page is really gone, and the answer is the delete's own: in the same
   * turn when no live document had to be settled, a promise otherwise. A
   * refusal is answered and a failed removal rejects; neither reads as done. */
  const dropped = (id: string, then: () => void): ArtifactRemoval | Promise<ArtifactRemoval> => {
    const done = (result: ArtifactRemoval): ArtifactRemoval => {
      if (result === true) then();
      return typeof result === "object" ? { ok: false, status: result.status, error: result.error } : result;
    };
    const result = pages.drop(id);
    return result instanceof Promise ? result.then(done) : done(result);
  };
  const tell = (botId: string, id?: string, deleted = false) => {
    options.onChange?.({ kind: ARTIFACTS_FRAME, botId, ...(id ? { artifactId: id } : {}), ...(deleted ? { deleted: true } : {}) });
  };

  /** The page as the artifact it answers for; its document is read when asked. */
  const asArtifact = (page: PageRecord | null): Artifact | null => {
    const head = page?.versions.at(-1);
    if (!page || !head || !refreshesItself(page)) return null;
    const entry = kept.get(page.id);
    const self = page.selfRefresh!;
    const artifact = {
      id: page.id,
      botId: page.botId,
      ...(page.threadId ? { threadId: page.threadId } : {}),
      ...(page.ownerId ? { ownerPrincipalId: page.ownerId } : {}),
      title: page.title ?? head.title,
      ...(self.source ? { source: self.source } : {}),
      ...(self.intervalSeconds ? { intervalSeconds: self.intervalSeconds } : {}),
      favorite: page.pinned === true,
      popped: page.window?.open === true,
      ...(page.window?.bounds ? { bounds: { ...page.window.bounds } } : {}),
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      rev: Math.max(entry?.rev ?? 0, head.n),
      refresh: { ...(entry?.refresh ?? IDLE) },
      ...(entry?.data ? { data: entry.data } : {}),
    } as Artifact;
    // the document only when a caller reads it: the refresher never does
    Object.defineProperty(artifact, "html", { enumerable: true, configurable: true, get: () => pages.content(page.id, head.n) ?? "" });
    return artifact;
  };
  const live = () => pages.list(undefined).filter(refreshesItself);
  const one = (id: string) => asArtifact(pages.get(id));
  /** A new document is a new version: the one cap's bytes, as for any page. */
  const roomFor = (current: Artifact, next: Artifact) =>
    artifactDocument(current) === artifactDocument(next) ? null : pages.room({ pageId: next.id, botId: next.botId, bytes: pageSourceDigest(next.html).bytes });

  /** Write the page's settings and, when its document changed, a new
   * version; keep its counter, run and data. One index write. */
  const write = (current: Artifact, next: Artifact, durable = true): Artifact => {
    const documentChanged = artifactDocument(current) !== artifactDocument(next);
    pages.change((all, content) => {
      const page = all.find((entry) => entry.id === next.id);
      if (!page) return;
      const entry = kept.get(page.id) ?? { rev: next.rev, refresh: next.refresh };
      if (documentChanged) {
        const head = page.versions.at(-1);
        if (head && current.data) entry.versions = { ...entry.versions, [String(head.n)]: current.data };
        page.versions.push(sourcePageVersion(next.rev, next, next.updatedAt));
        content(page.id, next.rev, next.html);
        page.history.push({ at: next.updatedAt, action: "propose", version: next.rev });
        // the oldest go first; a version the person published stays
        while (page.versions.length > PAGE_SOURCE_VERSIONS) {
          const at = page.versions.findIndex((version) => version.n !== page.currentVersion);
          if (at < 0) break;
          const [gone] = page.versions.splice(at, 1);
          content(page.id, gone!.n, null);
          if (entry.versions) delete entry.versions[String(gone!.n)];
        }
        if (next.title !== current.title) delete page.title;
      }
      page.selfRefresh = { ...(next.source ? { source: next.source } : {}), ...(next.intervalSeconds ? { intervalSeconds: next.intervalSeconds } : {}) };
      page.pinned = next.favorite;
      const window = pageWindowOf(next);
      if (window) page.window = window;
      else delete page.window;
      if (next.threadId) page.threadId = next.threadId;
      else page.threadId = "";
      page.updatedAt = next.updatedAt;
      kept.set(page.id, { ...entry, rev: next.rev, refresh: next.refresh, ...(next.data ? { data: next.data } : {}) });
      if (!next.data) delete kept.get(page.id)!.data;
    });
    save(durable);
    tell(next.botId, next.id);
    if (documentChanged) options.onPageChanged?.(pageVersionChanged(next.id, next.rev, false));
    return one(next.id) ?? next;
  };
  /** A run or a resume: only what is kept beside the index changes. */
  const note = (next: Artifact, durable: boolean): Artifact => {
    const entry = kept.get(next.id);
    kept.set(next.id, { ...entry, rev: next.rev, refresh: next.refresh, ...(next.data ? { data: next.data } : {}) });
    save(durable);
    tell(next.botId, next.id);
    return one(next.id) ?? next;
  };

  return {
    list(botId) {
      return live().filter((page) => page.botId === botId).map(asArtifact).filter((artifact): artifact is Artifact => artifact !== null);
    },
    all() {
      return live().map(asArtifact).filter((artifact): artifact is Artifact => artifact !== null);
    },
    get: one,
    create(botId, threadId, input, ownerPrincipalId): ArtifactResult {
      const parsed = parseArtifactFields(input, true);
      if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
      if (parsed.value.intervalSeconds && !parsed.value.source) return { ok: false, status: 400, error: "interval_seconds needs a source to re-run." };
      // D-20261210-034: the person's one cap of pages, this one counted like any other
      const full = pages.room({ ...(ownerPrincipalId ? { ownerId: ownerPrincipalId } : {}), botId, bytes: pageSourceDigest(parsed.value.html!).bytes });
      if (full) return { ok: false, status: full.status, error: full.error };
      const at = now();
      const base: Artifact = {
        id: newSourcePageId(), botId, ...(threadId ? { threadId } : {}), ...(ownerPrincipalId ? { ownerPrincipalId } : {}),
        title: parsed.value.title!, html: parsed.value.html!, favorite: false, popped: false, createdAt: at, updatedAt: at, rev: 0, refresh: { ...IDLE },
      };
      const artifact = { ...applyArtifactFields(base, parsed.value, at), rev: 1 };
      const { html: _html, data: _data, refresh: _refresh, rev: _rev, ...fields } = artifact;
      pages.change((all, content) => {
        all.push(sourcePageRecord(fields, [sourcePageVersion(1, artifact, at)]));
        content(artifact.id, 1, artifact.html);
      });
      kept.set(artifact.id, { rev: 1, refresh: artifact.refresh });
      save();
      tell(botId, artifact.id);
      return { ok: true, artifact: one(artifact.id) ?? artifact };
    },
    update(botId, id, input) {
      const current = one(id);
      if (!current || current.botId !== botId) return { ok: false, status: 404, error: NO_SUCH };
      const parsed = parseArtifactFields(input, false);
      if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
      const next = applyArtifactFields({ ...current, html: current.html }, parsed.value, now());
      if (next.intervalSeconds && !next.source) return { ok: false, status: 400, error: "interval_seconds needs a source to re-run." };
      const full = roomFor(current, next);
      if (full) return { ok: false, status: full.status, error: full.error };
      return { ok: true, artifact: write({ ...current, html: current.html }, next) };
    },
    setFlags(id, flags) {
      const current = one(id);
      if (!current) return { ok: false, status: 404, error: "no such page" };
      const fields: { favorite?: boolean; popped?: boolean } = {};
      if (typeof flags.favorite === "boolean") fields.favorite = flags.favorite;
      if (typeof flags.popped === "boolean") fields.popped = flags.popped;
      if (fields.favorite === undefined && fields.popped === undefined) return { ok: false, status: 400, error: "send favorite or popped" };
      const html = current.html;
      return { ok: true, artifact: write({ ...current, html }, applyArtifactFields({ ...current, html }, fields, now())) };
    },
    remove(id, botId) {
      const current = one(id);
      if (!current || (botId !== undefined && current.botId !== botId)) return false;
      return dropped(id, () => {
        if (kept.delete(id)) save();
        tell(current.botId, id, true);
      });
    },
    removeBot(botId) {
      // counted, saved and told once each delete has answered: a page that
      // stays (its typed text could not be filed, its removal failed) is
      // said on the server and is not counted
      const went = (results: Array<ArtifactRemoval | Error>) => results.filter((result) => result === true).length;
      const finish = (results: Array<ArtifactRemoval | Error>) => {
        const stayed = results.filter((result) => typeof result === "object").length;
        if (stayed) console.warn(`[pages] ${stayed} page(s) of a removed bot were not deleted`);
        if (went(results)) {
          save();
          tell(botId);
        }
        return went(results);
      };
      const results = live().filter((page) => page.botId === botId).map((page) => dropped(page.id, () => kept.delete(page.id)));
      if (!results.some((result) => result instanceof Promise)) return finish(results as ArtifactRemoval[]);
      // a session had to be settled: the count comes later, and this promise
      // never rejects, since nobody awaits the removal of a bot's pages
      return Promise.all(results.map((result) => Promise.resolve(result).catch(() => new Error("not removed")))).then((answers) => {
        try { return finish(answers); } catch {
          console.warn("[pages] the removal of a bot's pages did not finish");
          return went(answers);
        }
      });
    },
    detachThread(threadId) {
      if (!threadId) return 0;
      let detached = 0;
      for (const page of live()) {
        if (page.threadId !== threadId || (page.pinned !== true && page.window?.open !== true)) continue;
        const current = asArtifact(page);
        if (!current) continue;
        const { threadId: _gone, ...rest } = { ...current, html: current.html };
        write({ ...current, html: current.html }, { ...rest, updatedAt: now(), rev: current.rev + 1 });
        detached += 1;
      }
      return detached;
    },
    recordRun(id, run: ArtifactRun) {
      const current = one(id);
      if (!current) return null;
      const next = note(artifactAfterRun(current, run, now()), false);
      // new data: the person's open page and its readers read it again (never the
      // run itself: a run that kept no data tells nobody)
      if (next.data && next.data.at !== current.data?.at) {
        options.onPageChanged?.(pageDataChanged(id, next.ownerPrincipalId ? { audience: next.ownerPrincipalId } : {}));
      }
      return next;
    },
    resume(id) {
      const current = one(id);
      if (!current) return null;
      const next = artifactResumed(current);
      return next ? note(next, true) : current;
    },
    versions(id) {
      const page = pages.get(id);
      if (!page || !refreshesItself(page)) return [];
      const data = kept.get(id)?.versions ?? {};
      return page.versions.slice(0, -1).map((version): ArtifactVersion => ({
        rev: version.n,
        at: version.createdAt,
        title: version.title,
        html: pages.content(id, version.n) ?? "",
        ...(version.selfRefresh?.source ? { source: version.selfRefresh.source } : {}),
        ...(version.selfRefresh?.intervalSeconds ? { intervalSeconds: version.selfRefresh.intervalSeconds } : {}),
        ...(data[String(version.n)] ? { data: data[String(version.n)] } : {}),
      }));
    },
    versionMarks(id): ArtifactVersionMark[] {
      const page = pages.get(id);
      if (!page || !refreshesItself(page)) return [];
      return page.versions.slice(0, -1).map((version) => ({ rev: version.n, at: version.createdAt, title: version.title, bytes: version.bytes }));
    },
    restore(botId, id, rev) {
      const current = one(id);
      if (!current || current.botId !== botId) return { ok: false, status: 404, error: NO_SUCH };
      const found = this.versions(id).find((item) => item.rev === rev);
      if (!found) return { ok: false, status: 404, error: "No saved version with that number." };
      const live = { ...current, html: current.html };
      if (artifactDocument(live) === artifactDocument(found)) return { ok: true, artifact: current };
      const next: Artifact = { ...live, title: found.title, html: found.html, updatedAt: now(), rev: current.rev + 1, refresh: { ...IDLE } };
      if (found.source) next.source = found.source;
      else delete next.source;
      if (found.intervalSeconds !== undefined) next.intervalSeconds = found.intervalSeconds;
      else delete next.intervalSeconds;
      if (found.data) next.data = found.data;
      else delete next.data;
      const full = roomFor(live, next);
      if (full) return { ok: false, status: full.status, error: full.error };
      return { ok: true, artifact: write(live, next) };
    },
  };
}

/** The page registry, with what is left of artifacts.json beside it: an
 * artifact that could not move (page-source-migration.ts). New pages go to
 * the registry; an id answers from the store that holds it. */
export function joinArtifactStores(pages: ArtifactStore, earlier: ArtifactStore): ArtifactStore {
  const holder = (id: string) => (pages.get(id) ? pages : earlier);
  // an artifact already moved is the page's, never listed twice
  const notMoved = (list: Artifact[]) => list.filter((artifact) => !pages.get(artifact.id));
  return {
    list: (botId) => [...pages.list(botId), ...notMoved(earlier.list(botId))],
    all: () => [...pages.all(), ...notMoved(earlier.all())],
    get: (id) => pages.get(id) ?? earlier.get(id),
    // the page registry's one cap (D-20261210-034)
    create: (botId, threadId, input, owner) => pages.create(botId, threadId, input, owner),
    update: (botId, id, input) => holder(id).update(botId, id, input),
    setFlags: (id, flags) => holder(id).setFlags(id, flags),
    remove: (id, botId) => holder(id).remove(id, botId),
    removeBot: (botId) => {
      const [moved, left] = [pages.removeBot(botId), earlier.removeBot(botId)];
      return typeof moved === "number" && typeof left === "number" ? moved + left : Promise.all([moved, left]).then(([a, b]) => a + b);
    },
    detachThread: (threadId) => pages.detachThread(threadId) + earlier.detachThread(threadId),
    recordRun: (id, run) => holder(id).recordRun(id, run),
    resume: (id) => holder(id).resume(id),
    versions: (id) => holder(id).versions(id),
    versionMarks: (id) => holder(id).versionMarks(id),
    restore: (botId, id, rev) => holder(id).restore(botId, id, rev),
  };
}
