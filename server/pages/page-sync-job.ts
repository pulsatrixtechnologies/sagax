import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assignPageFolders, pageFolderFiles, pullPage, pushPage,
  type PageFolder, type PageSyncState, type SyncablePage, type SyncConflict,
} from "../../shared/page-sync.ts";
import { PAGE_LIMITS, PAGE_KINDS, parsePageTitle } from "../../shared/published-pages.ts";
import { writeFileAtomicIfChanged } from "../atomic.ts";
import { GithubPageFolder, type GithubRequest } from "./page-github.ts";
import type { PageStore } from "./page-store.ts";
import type { PageRecord, PublishedPages } from "./published-pages.ts";

interface Dependencies {
  dir: string;
  pages: PublishedPages;
  store: PageStore;
  connect(person: string): Promise<GithubRequest | undefined>;
  active?(page: PageRecord): boolean;
  busy?(id: string): boolean;
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function revision(repository: string, conflict: SyncConflict) {
  return digest(JSON.stringify([repository, conflict]));
}

interface Saved extends PageSyncState {
  imported?: Record<string, string>;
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

export class PageSyncJob {
  private readonly deps: Dependencies;
  readonly settings;
  private readonly running = new Set<string>();
  private readonly errors = new Map<string, string>();
  private next = 0;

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
  private file(id: string) {
    return join(this.deps.dir, "published-pages", id, "sync.json");
  }

  private saved(id: string, person: string, repository: string) {
    const path = this.file(id);
    if (!existsSync(path)) return undefined;
    const saved: Saved = JSON.parse(readFileSync(path, "utf8"));
    return saved.repository === repository && saved.person === person ? saved : undefined;
  }

  status(person: string) {
    const { repository, pages } = this.settings.get(person);
    const conflicts: SyncConflict[] = [];
    const selected = this.owned(person).filter(page => Object.hasOwn(pages, page.id));
    if (repository) {
      for (const { id } of selected) {
        if (pages[id].synced) conflicts.push(...(this.saved(id, person, repository)?.conflicts ?? []));
      }
    }
    return { repository, pages: Object.fromEntries(selected.map(({ id }) => [id, pages[id]])),
      conflicts: conflicts.map(item => ({ ...item, revision: revision(repository!, item) })), error: this.errors.get(person) ?? null };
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

  async run(person: string, resolution?: Resolution) {
    if (this.running.has(person)) return false;
    this.running.add(person);
    this.errors.delete(person);
    try {
      const { repository, pages } = this.settings.get(person);
      if (!repository) return false;
      const saved = new Map<string, Saved>();
      const selected = [];
      for (const page of this.owned(person)) {
        const state = this.saved(page.id, person, repository);
        if (state) saved.set(page.id, state);
        if (pages[page.id]?.synced) selected.push(page);
      }
      if (!selected.length) return false;
      const request = await this.deps.connect(person);
      if (!request) {
        this.errors.set(person, "github_disconnected");
        return false;
      }
      const folders = assignPageFolders(selected.map(page => ({
        pageId: page.id, title: page.title ?? page.versions.at(-1)!.title,
      })), Object.fromEntries([...saved].map(([id, state]) => [id, state.folder])));
      for (const page of selected) {
        if (resolution && page.id !== resolution.pageId) continue;
        try {
          const state = saved.get(page.id) ?? { repository, person, folder: folders[page.id], synced: null, conflicts: [] };
          await this.sync(request, page, state, pages[page.id].includeRecords, resolution);
        } catch {
          this.errors.set(person, "sync_failed");
        }
      }
      return !this.errors.has(person) && (!resolution || selected.some(page => page.id === resolution.pageId));
    } catch {
      this.errors.set(person, "sync_failed");
      return false;
    } finally {
      this.running.delete(person);
    }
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
    const repo = new GithubPageFolder(request, repository, folder, current);
    const paths = [...new Set([...Object.keys(local), ...Object.keys(base)])];
    await repo.load(paths);
    const remoteMeta = await repo.readFile(folder, "meta.json");
    if (remoteMeta && remoteMeta !== base["meta.json"]) {
      const kind = JSON.parse(remoteMeta).kind;
      const name = kind === "html" || kind === "design" ? "page.html" : "page.md";
      if (!paths.includes(name)) await repo.load([name]);
    }
    if (resolution) {
      const { path, side } = resolution;
      const conflict = state.conflicts.find(item => item.path === path);
      if (!conflict || resolution.revision !== revision(repository, conflict) || conflict.local !== (local[path] ?? null) || conflict.remote !== await repo.readFile(folder, path)) throw Error("Stale choice");
      setFile(base, path, conflict[side === "local" ? "remote" : "local"]);
    }
    // A retry after a partial upload can find identical changes on both sides.
    for (const path of paths) {
      if ((comparable[path] ?? null) === await repo.readFile(folder, path)) setFile(base, path, comparable[path]);
    }
    const pull = await pullPage(repo, folder, id, comparable, { synced: base, conflicts: [] });
    // Only push local-only changes. A pulled or conflicting path is already
    // accounted for by pullPage, including a remote deletion.
    const skip = [...Object.keys(imported), ...pull.pulled, ...pull.removed, ...pull.conflicts.map(item => item.path)];
    for (const path of skip) setFile(base, path, local[path]);
    await pushPage(repo, folder, source, { synced: base, conflicts: [] }, { includeRecords });
    if (!current()) throw Error("Page changed");
    const merged = { ...local };
    for (const path of pull.pulled) merged[path] = pull.synced[path];
    const metadata = JSON.parse(merged["meta.json"]);
    const title = parsePageTitle(metadata.title);
    if (!title || !PAGE_KINDS.includes(metadata.kind)) throw Error("Invalid metadata");
    const document = metadata.kind === "html" || metadata.kind === "design" ? "page.html" : "page.md";
    const content = merged[document];
    if (content === undefined || pull.removed.some(path => path === document || path === "meta.json")) throw Error("Missing document");
    if (content !== source.content || metadata.kind !== source.kind || title !== source.title) {
      const edited = pages.edit(id, { title, kind: metadata.kind, content, by: person, hold: true });
      if (!edited.ok) throw Error("Invalid page");
      if (title !== source.title) pages.rename(id, title, person);
    }
    if (includeRecords && (pull.pulled.includes("records.json") || pull.removed.includes("records.json"))) {
      const rows = pull.removed.includes("records.json") ? {} : JSON.parse(merged["records.json"]);
      store.replaceSharedRows(id, rows, person, PAGE_LIMITS.bytesPerOwner - pages.ownerBytes(page.ownerId));
    }
    if (pull.pulled.length || pull.removed.length) {
      const after = pageFolderFiles(this.snapshot(pages.get(id)!, includeRecords), { includeRecords });
      for (const path of ["meta.json", "records.json"]) {
        if (after[path] !== undefined && after[path] !== pull.synced[path]
          && !pull.conflicts.some(item => item.path === path)) imported[path] = digest(after[path]);
        else delete imported[path];
      }
    }
    writeFileAtomicIfChanged(this.file(id), JSON.stringify({ ...state, imported, synced: pull.synced, conflicts: pull.conflicts }), { mode: 0o600 });
  }
}
