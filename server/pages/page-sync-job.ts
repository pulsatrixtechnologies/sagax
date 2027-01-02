import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import {
  assignPageFolders, pageFolderFiles, pullPage, pushPage,
  type PageFolder, type PageSyncState, type SyncablePage, type SyncConflict,
} from "../../shared/page-sync.ts";
import { PAGE_LIMITS, PAGE_KINDS, parsePageTitle } from "../../shared/published-pages.ts";
import { writeFileAtomicIfChanged } from "../atomic.ts";
import { GithubPageFolder, PAGE_FILES, PageRequestError, type GithubRequest } from "./page-github.ts";
import type { PageStore } from "./page-store.ts";
import type { PageRecord, PublishedPages } from "./published-pages.ts";

interface Dependencies {
  dir: string;
  pages: PublishedPages;
  store: PageStore;
  connect(person: string): Promise<GithubRequest | undefined>;
  active?(page: PageRecord): boolean;
  busy?(id: string): boolean;
  /** One-person server only: whether GitHub accepts the saved account. */
  connected?(): Promise<boolean>;
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function revision(repository: string, conflict: SyncConflict) {
  return digest(JSON.stringify([repository, conflict]));
}

type Failure = PageRequestError["code"] | "busy" | "github_disconnected" | "sync_failed" | SyncError["code"];
class SyncError extends Error {
  readonly code: "stale_choice" | "missing_metadata" | "inactive_file" | "missing_document" | "invalid_file";

  constructor(code: SyncError["code"]) {
    super(code);
    this.code = code;
  }
}

interface Saved extends PageSyncState {
  error?: Failure;
  imported?: Record<string, string>;
  /** Both sides are not equal yet, without a choice to make: the next pass
   * finishes, for example by removing the document of the former format. */
  waiting?: true;
  /** Digest of the page as the last finished pass left it. */
  seen?: string;
  repository: string;
  person: string;
  folder: string;
}
interface Resolution {
  revision: string;
  pageId: string;
  path: string;
  side: "local" | "remote";
}

function setFile(files: PageFolder, path: string, value: string | null | undefined) {
  if (value == null) delete files[path];
  else files[path] = value;
}

function parse(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    throw new SyncError("invalid_file");
  }
}

function readMeta(content: string) {
  const { title, kind } = (parse(content) ?? {}) as Record<string, unknown>;
  const name = parsePageTitle(title);
  const known = PAGE_KINDS.find(item => item === kind);
  if (!name || !known) throw new SyncError("invalid_file");
  return { title: name, kind: known, document: known === "html" || known === "design" ? "page.html" : "page.md" };
}

/** The same metadata, apart from the date Sagax writes at each change. */
function onlyDateDiffers(left: string | undefined, right: string | null) {
  if (left === undefined || right === null) return false;
  try {
    const [ours, theirs] = [left, right].map(text => JSON.stringify({ ...JSON.parse(text), updatedAt: null }));
    return ours === theirs;
  } catch {
    return false;
  }
}

function emptyRows(content: string) {
  const rows = parse(content);
  return rows !== null && typeof rows === "object" && !Array.isArray(rows)
    && Object.values(rows).every(group => group !== null && typeof group === "object"
      && !Array.isArray(group) && Object.keys(group).length === 0);
}

export class PageSyncJob {
  private readonly deps: Dependencies;
  readonly settings;
  private readonly running = new Set<string>();
  private readonly errors = new Map<string, { repository: string; person: string; error: Failure }>();
  private next = 0;
  private readonly retries = new Set<string>();

  async retry(person: string) {
    if (this.running.has(person) || this.retries.has(person)) return false;
    this.retries.add(person);
    try {
      await this.run(person, undefined, true);
      // A completed pass can report per-page failures in status.
      return true;
    } finally {
      setTimeout(() => this.retries.delete(person), 3000).unref();
    }
  }

  constructor(deps: Dependencies) {
    this.deps = deps;
    this.settings = deps.pages.syncSettings;
  }

  owned(person: string) {
    const { pages, active } = this.deps;
    return pages.list(person === "local" && !pages.organizationServer() ? undefined : person)
      .filter(page => !page.conversationOnly && (!active || active(page)));
  }

  // Lives with the versions so page removal also removes both sides of a conflict.
  private file(id: string, person: string, repository: string, writing = false) {
    // Keep the original checkpoint in place. Each additional destination
    // gets its own comparison base and stable folder across restarts.
    const dir = join(this.deps.dir, "published-pages", id);
    const scoped = join(dir, "sync-" + digest(JSON.stringify([person, repository])) + ".json");
    if (existsSync(scoped)) return scoped;
    const original = join(dir, "sync.json");
    if (!writing || !existsSync(original)) return original;
    const saved: Saved = JSON.parse(readFileSync(original, "utf8"));
    if (saved.repository !== repository || saved.person !== person) return scoped;
    return original;
  }

  private saved(id: string, person: string, repository: string) {
    const path = this.file(id, person, repository);
    if (!existsSync(path)) return undefined;
    const saved = parse(readFileSync(path, "utf8")) as Saved | null;
    if (!saved || typeof saved.repository !== "string" || typeof saved.folder !== "string" || !Array.isArray(saved.conflicts)) {
      throw new SyncError("invalid_file");
    }
    return saved.repository === repository && saved.person === person ? saved : undefined;
  }

  status(person: string) {
    const { repository, pages } = this.settings.get(person);
    const conflicts: SyncConflict[] = [];
    const states = this.owned(person).map(page => {
      const { id } = page;
      const choice = pages[id];
      if (!repository) return [id, { state: "local", error: null }] as const;
      let saved;
      try {
        saved = this.saved(id, person, repository);
      } catch {
        return [id, { state: "error", error: "sync_failed" }] as const;
      }
      if (!choice?.synced) return [id, { state: "local", error: null }] as const;
      const pending = this.errors.get(id);
      const error = pending?.repository === repository && pending.person === person ? pending.error : saved?.error ?? null;
      if (saved) conflicts.push(...saved.conflicts);
      if (error === "busy") return [id, { state: "busy", error: null }] as const;
      // A refused choice leaves the question open: it is not a failed sync.
      const state = error && !(error === "stale_choice" && saved?.conflicts.length) ? "error" : saved?.conflicts.length ? "conflict" : saved?.synced && !saved.waiting && saved.seen === this.seen(page, choice.includeRecords) ? "synced" : "pending";
      return [id, { state, error }] as const;
    });
    const selected = states.filter(([id]) => Object.hasOwn(pages, id));
    return { repository, pages: Object.fromEntries(selected.map(([id]) => [id, pages[id]])),
      states: Object.fromEntries(states), error: states.find(([, entry]) => entry.error)?.[1].error ?? null,
      conflicts: conflicts.map(item => ({ ...item, revision: revision(repository!, item) })) };
  }

  /** The status, and on a one-person server whether GitHub is connected. An
   * organization server says it with the person's own connections. */
  async screen(person: string) {
    const { connected, pages } = this.deps;
    const solo = connected && !pages.organizationServer();
    return { ...this.status(person), ...(solo ? { github: await connected() ? "connected" : "none" } : {}) };
  }

  private save(id: string, state: Saved) {
    writeFileAtomicIfChanged(this.file(id, state.person, state.repository, true), JSON.stringify(state), { mode: 0o600 });
    this.errors.delete(id);
  }

  // The existing page refresher calls this every five seconds.
  async tick(now = Date.now()) {
    if (now < this.next) return;
    this.next = now + 60_000;
    const { pages } = this.deps;
    const people = pages.organizationServer()
      ? new Set(pages.list(undefined).flatMap(page => page.ownerId ? [page.ownerId.toLowerCase()] : []))
      : ["local"];
    for (const person of people) if (this.settings.repository(person)) await this.run(person);
  }

  private snapshot(page: PageRecord, records: boolean): SyncablePage {
    const version = page.versions.at(-1)!;
    const content = this.deps.pages.content(page.id, version.n);
    if (content === null) throw Error("Missing page");
    return { pageId: page.id, title: page.title ?? version.title, kind: version.kind, content,
      updatedAt: page.updatedAt, ...(records ? { records: this.deps.store.sharedRows(page.id) } : {}) };
  }

  private seen(page: PageRecord, includeRecords: boolean) {
    try {
      return digest(JSON.stringify(pageFolderFiles(this.snapshot(page, includeRecords), { includeRecords })));
    } catch {
      return null;
    }
  }

  async run(person: string, resolution?: Resolution, retry = false) {
    if (this.running.has(person)) return false;
    this.running.add(person);
    try {
      const { repository, pages } = this.settings.get(person);
      if (!repository) return false;
      const owned = this.owned(person);
      const selected = owned.filter(page => pages[page.id]?.synced && (!resolution || page.id === resolution.pageId));
      if (!selected.length) return false;
      const saved = new Map<string, Saved>();
      const unreadable = new Set<string>();
      for (const page of owned) {
        try {
          const state = this.saved(page.id, person, repository);
          if (state) saved.set(page.id, state);
        } catch (error) {
          // Only an explicit retry can set aside a broken checkpoint.
          // Without a base, competing edits still require a choice.
          if (retry && pages[page.id]?.synced && error instanceof SyncError && error.code === "invalid_file") {
            const path = this.file(page.id, person, repository);
            try {
              renameSync(path, path + ".broken-" + Date.now());
              continue;
            } catch { /* Keep reporting the failure until recovery succeeds. */ }
          }
          unreadable.add(page.id);
        }
      }
      const folders = assignPageFolders(selected.map(page => ({
        pageId: page.id, title: page.title ?? page.versions.at(-1)!.title,
      })), Object.fromEntries([...saved].map(([id, state]) => [id, state.folder])));
      let request: GithubRequest | undefined;
      let failure: Failure = "github_disconnected";
      try {
        request = await this.deps.connect(person);
      } catch {
        failure = "sync_failed";
      }
      let ok = true;
      for (const page of selected) {
        if (unreadable.has(page.id)) {
          this.errors.set(page.id, { person, repository, error: "sync_failed" });
          ok = false;
          continue;
        }
        const state = saved.get(page.id) ?? { repository, person, folder: folders[page.id], synced: null, conflicts: [] };
        try {
          if (this.deps.busy?.(page.id)) {
            this.recordFailure(page, state, "busy");
          } else if (request) {
            await this.sync(request, page, state, pages[page.id].includeRecords, resolution);
            continue;
          } else this.recordFailure(page, state, failure);
        } catch (error) {
          const reason = error instanceof PageRequestError ? error.code
            : error instanceof SyncError ? error.code : this.deps.busy?.(page.id) ? "busy" : "sync_failed";
          this.recordFailure(page, state, reason);
        }
        ok = false;
      }
      return ok;
    } catch {
      return false;
    } finally {
      this.running.delete(person);
    }
  }

  private recordFailure(page: PageRecord, state: Saved, error: Failure) {
    const fresh = this.deps.pages.get(page.id);
    if (!fresh || fresh.ownerId !== page.ownerId || this.settings.repository(state.person) !== state.repository) return;
    try {
      this.save(page.id, { ...state, error });
      return;
    } catch {
      // Report the failure even if the checkpoint cannot be written.
    }
    this.errors.set(page.id, { person: state.person, repository: state.repository, error });
  }

  private async sync(request: GithubRequest, page: PageRecord, state: Saved, includeRecords: boolean, resolution?: Resolution) {
    const { pages, store, busy, active } = this.deps;
    const { folder, repository, person } = state;
    const id = page.id;
    const source = this.snapshot(page, includeRecords);
    const current = () => {
      const fresh = pages.get(id);
      const choice = this.settings.pageChoice(person, id);
      return !!fresh && fresh.ownerId === page.ownerId && !fresh.conversationOnly && (!active || active(fresh))
        && !busy?.(id) && this.settings.repository(person) === repository && choice.synced
        && choice.includeRecords === includeRecords && fresh.versions.at(-1)?.n === page.versions.at(-1)?.n
        && fresh.updatedAt === page.updatedAt
        && (!includeRecords || JSON.stringify(store.sharedRows(id)) === JSON.stringify(source.records));
    };
    const local = pageFolderFiles(source, { includeRecords });
    const base = { ...state.synced };
    // A pull may reformat JSON or assign a local timestamp. Compare the
    // unchanged import against its original repository representation.
    const comparable = { ...local };
    const imported: Record<string, string> = {};
    for (const [path, hash] of Object.entries(state.imported ?? {})) {
      if (local[path] !== undefined && digest(local[path]) === hash) {
        setFile(comparable, path, base[path]);
        imported[path] = hash;
      }
    }
    // Remember each upload at once: if the page changes before the pass ends,
    // the next one must not take our own upload for an edit made on GitHub.
    const repo = new GithubPageFolder(request, repository, folder, current, (path, content) => {
      const uploaded = { ...state.synced };
      setFile(uploaded, path, content);
      state.synced = uploaded;
      if (state.imported) delete state.imported[path];
    });
    await repo.open(base, [...Object.keys(base), ...state.conflicts.filter(item => item.remote !== null).map(item => item.path)]);
    if (resolution) {
      const { path, side } = resolution;
      const conflict = state.conflicts.find(item => item.path === path);
      if (!conflict || resolution.revision !== revision(repository, conflict) || conflict.local !== (local[path] ?? null) || conflict.remote !== await repo.readFile(folder, path)) throw new SyncError("stale_choice");
      // Never advance the checkpoint for a version we cannot import.
      if (side === "remote" && path === "meta.json" && conflict.remote === null) throw new SyncError("missing_metadata");
      if (side === "remote" && conflict.local === null) throw new SyncError("inactive_file");
      delete imported[path];
      setFile(comparable, path, local[path]);
      setFile(base, path, conflict[side === "local" ? "remote" : "local"]);
    }
    // A retry after a partial upload can find identical changes on both sides.
    for (const path of PAGE_FILES) {
      if ((comparable[path] ?? null) === await repo.readFile(folder, path)) setFile(base, path, comparable[path]);
    }
    // A date is not a choice to make: the Sagax one replaces it.
    const metadata = await repo.readFile(folder, "meta.json");
    if (onlyDateDiffers(comparable["meta.json"], metadata) && comparable["meta.json"] !== base["meta.json"]) setFile(base, "meta.json", metadata);
    const pull = await pullPage(repo, folder, id, comparable, { synced: base, conflicts: [] });
    const merged = { ...local };
    for (const path of pull.pulled) merged[path] = pull.synced[path];
    const { title, kind, document } = readMeta(merged["meta.json"]);
    const drop = (path: string) => {
      pull.pulled = pull.pulled.filter(item => item !== path);
      pull.removed = pull.removed.filter(item => item !== path);
      pull.conflicts = pull.conflicts.filter(item => item.path !== path);
    };
    // A format accepted from GitHub comes with its document. Sagax holds none
    // under that name, whatever the last synced folder says.
    if (local[document] === undefined) {
      const incoming = await repo.readFile(folder, document);
      if (incoming === null) throw new SyncError("missing_document");
      drop(document);
      pull.pulled.push(document);
      merged[document] = pull.synced[document] = incoming;
    }
    // Keep the comparison base until a choice is made. A kind change may
    // remove the old document while providing a different active document.
    const confirm = (path: string) => {
      if (resolution?.path === path) return;
      pull.conflicts.push({ pageId: id, folder, path, local: local[path], remote: pull.synced[path] ?? null, base: base[path] });
      pull.removed = pull.removed.filter(item => item !== path);
      pull.pulled = pull.pulled.filter(item => item !== path);
      pull.synced[path] = base[path];
    };
    if (resolution?.side === "remote" && resolution.path.startsWith("page.") && resolution.path !== document) {
      throw new SyncError("inactive_file");
    }
    if (pull.removed.includes("meta.json")) confirm("meta.json");
    if (pull.removed.includes(document)) confirm(document);
    const records = "records.json";
    if (includeRecords && (pull.removed.includes(records) ||
      (pull.pulled.includes(records) && Object.keys(source.records as object).length && emptyRows(merged[records])))) {
      confirm(records);
    }
    // While the format is in conflict, the document of the other format
    // belongs to that choice.
    let awaited: string | undefined;
    const format = pull.conflicts.find(item => item.path === "meta.json" && item.remote !== null);
    if (format) {
      try {
        awaited = readMeta(format.remote!).document;
        if (local[awaited] === undefined && await repo.readFile(folder, awaited) === null) format.blocked = "missing_document";
      } catch {
        format.blocked = "invalid_file";
      }
    }
    const room = PAGE_LIMITS.bytesPerOwner - pages.ownerBytes(page.ownerId);
    const rows = pull.conflicts.find(item => item.path === records && item.remote !== null);
    if (rows && includeRecords) {
      try {
        store.stageSharedRows(id, parse(rows.remote!), person, room);
      } catch {
        rows.blocked = "invalid_file";
      }
    }
    // A file the page does not use now, by its format or its settings, is
    // never imported, so it never becomes the comparison base. It leaves
    // GitHub when Sagax still holds that version or the person chose it.
    // Any other one stays there and waits for a choice.
    const held: string[] = [];
    for (const path of PAGE_FILES) {
      if (path === "meta.json" || path === document || (path === records && includeRecords)) continue;
      drop(path);
      const remote = await repo.readFile(folder, path);
      setFile(pull.synced, path, remote === null ? null : base[path]);
      if (local[path] !== undefined) held.push(path);
      if (remote === null) continue;
      const chosen = resolution?.path === path;
      if (chosen && path === awaited) throw new SyncError("stale_choice");
      const removable = chosen || (remote === base[path] && (path === records
        || page.versions.some(version => pages.content(id, version.n) === remote)));
      if (removable && path !== awaited) {
        if (local[path] === undefined) delete pull.synced[path];
        continue;
      }
      held.push(path);
      if (path !== awaited) pull.conflicts.push({ pageId: id, folder, path, local: null, remote, base: base[path] ?? null });
    }
    // Accept a deletion as an unpublished empty version. Remember its
    // representation so the next pass does not upload an empty file.
    const content = pull.removed.includes(document) ? "" : merged[document];
    if (content === undefined) throw Error("Missing document");
    // Only push local-only changes. A pulled or conflicting path is already
    // accounted for by pullPage, including a remote deletion.
    const skip = [...held, ...Object.keys(imported), ...pull.pulled, ...pull.removed, ...pull.conflicts.map(item => item.path)];
    for (const path of skip) setFile(base, path, local[path]);
    // The person may revert a local edit while the upload is in flight.
    // Even across a restart, matching the old snapshot no longer proves
    // that the repository still holds it.
    if (state.seen && !state.waiting && state.seen !== digest(JSON.stringify(local))) {
      state.waiting = true;
      this.save(id, state);
    }
    await pushPage(repo, folder, source, { synced: base, conflicts: [] }, { includeRecords });
    if (!current()) throw Error("Page changed");
    if (content !== source.content || kind !== source.kind || title !== source.title) {
      const edited = pages.edit(id, { title, kind, content, by: person, hold: true });
      if (!edited.ok) throw new SyncError("invalid_file");
      if (title !== source.title) pages.rename(id, title, person);
    }
    if (includeRecords && (pull.pulled.includes("records.json") || pull.removed.includes("records.json"))) {
      const rows = pull.removed.includes("records.json") ? {} : parse(merged["records.json"]);
      try {
        store.replaceSharedRows(id, rows, person, room);
      } catch {
        throw new SyncError("invalid_file");
      }
    }
    const after = pageFolderFiles(this.snapshot(pages.get(id)!, includeRecords), { includeRecords });
    if (pull.pulled.length || pull.removed.length) {
      for (const path of ["meta.json", "records.json", document]) {
        if (after[path] !== undefined && after[path] !== pull.synced[path]
          && !pull.conflicts.some(item => item.path === path)) imported[path] = digest(after[path]);
        else delete imported[path];
      }
    }
    // An import dates the page. The choices left must compare with that page,
    // not with the one before it.
    const conflicts = pull.conflicts.map(item => ({ ...item, local: after[item.path] ?? null }));
    let equal = true;
    for (const path of PAGE_FILES) {
      const same = after[path] !== undefined && imported[path] === digest(after[path]) ? pull.synced[path] : after[path];
      if ((same ?? null) !== await repo.readFile(folder, path)) equal = false;
    }
    const seen = digest(JSON.stringify(after));
    this.save(id, { ...state, seen, error: undefined, waiting: equal || conflicts.length ? undefined : true, imported, synced: pull.synced, conflicts });
  }
}
