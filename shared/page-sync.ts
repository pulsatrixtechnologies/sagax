// The pages sync engine (Lot 3 of the split of #6453): a person keeps their
// pages in a repository of their choice, and each page is one folder there.
// The folder holds the page document (page.html for an html or design page,
// page.md otherwise), a meta.json (title, kind, updated), and, only when the
// page's setting includes them, the page's own records as records.json. The
// engine pushes a changed page, pulls a page changed in the repository,
// compares by content hash against the last synced folder, and records a
// conflict as both versions for the person to choose between (the chooser is
// the screen lot). The repository is an interface, so the GitHub connection
// the person already has in the app, or the test fake, both drive it. Pure
// on both sides; nothing here talks to the network.

/** One page's folder in the repository: path inside the folder -> whole
 * file content. */
export type PageFolder = Record<string, string>;

/** A page as the app holds it, ready to sync. `records` are the page's own
 * rows: they stay in the app by default and go into the folder only when the
 * setting includes them (#6453). */
export interface SyncablePage {
  pageId: string;
  title: string;
  /** The kind decides the document's file name: html and design write
   * page.html, the rest page.md. */
  kind: "html" | "markdown" | "presentation" | "design";
  /** The page document, as the app holds it now. */
  content: string;
  /** The page's own records, JSON-able data. */
  records?: unknown;
  /** When the page last changed in the app. */
  updatedAt?: number;
}

/** What the person's per-page setting says for one page (#6453, the
 * settings lot owns where it is stored). */
export interface PageSyncOptions {
  /** Include the page's own records in its folder as records.json. Default
   * false: the records stay in the app. */
  includeRecords?: boolean;
}

/** The remote, one folder per page, plain files. The GitHub connection and
 * the test fake both implement it. */
export interface PageRemoteRepository {
  listFolders(): Promise<string[]>;
  listFiles(folder: string): Promise<string[]>;
  readFile(folder: string, path: string): Promise<string | null>;
  writeFile(folder: string, path: string, content: string): Promise<void>;
  removeFile(folder: string, path: string): Promise<void>;
}

/** FNV-1a of the content, as hex and length: the comparison a sync makes,
 * the shape the email body hash already uses. The same hash runs on both
 * sides. Pure. */
export function pageContentHash(content: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < content.length; index++) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}:${content.length}`;
}

/** The hash of a side that may not hold the file: a value distinct from any
 * content hash for "no file", so a file one side alone holds can be told
 * from a file both sides changed. */
function sideHash(content: string | null | undefined): string {
  return content == null ? "none" : pageContentHash(content);
}

/** The name of a page's folder in the repository: its title as a slug of
 * letters, numbers and dashes, the page id when the title leaves too little.
 * Pure. */
export function pageFolderName(page: Pick<SyncablePage, "pageId" | "title">): string {
  const slug = page.title.normalize("NFKC").trim().toLowerCase()
    .replace(/[^a-z0-9\u0080-\uffff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length >= 2 ? slug : page.pageId;
}

/** The folders a batch of pages takes together, pageId -> folder. Each page
 * takes its usual name, but a page whose name another page of the batch
 * already took gets a short stable suffix derived from its page id, so two
 * pages whose titles give the same slug never share one folder and conflict
 * at every sync. Pure. */
export function assignPageFolders(pages: Pick<SyncablePage, "pageId" | "title">[], existing: Record<string, string> = {}): Record<string, string> {
  const folders: Record<string, string> = { ...existing };
  const taken = new Set(Object.values(existing));
  for (const page of pages) {
    if (Object.hasOwn(existing, page.pageId)) continue;
    let name = pageFolderName(page);
    if (taken.has(name)) {
      for (let attempt = 1; taken.has(name); attempt++) {
        name = `${pageFolderName(page)}-${pageContentHash(`${page.pageId}:${attempt}`).slice(0, 6)}`;
      }
    }
    taken.add(name);
    folders[page.pageId] = name;
  }
  return folders;
}

/** The files a page's folder holds: the document, its meta, and the records
 * only when the setting includes them. Pure. */
export function pageFolderFiles(page: SyncablePage, options: PageSyncOptions = {}): PageFolder {
  const name = page.kind === "html" || page.kind === "design" ? "page.html" : "page.md";
  const files: PageFolder = {
    [name]: page.content,
    "meta.json": JSON.stringify({ title: page.title, kind: page.kind, updatedAt: page.updatedAt ?? null }),
  };
  if (options.includeRecords === true && page.records !== undefined) files["records.json"] = JSON.stringify(page.records, null, 2);
  return files;
}

/** What the app last synced for a page: its folder as it stood at the last
 * push or pull, `null` until the page has synced once. The caller stores
 * each result's `synced` here; conflicting paths keep their old base until
 * the person chooses, so the conflict stays visible. */
export interface PageSyncState {
  synced: PageFolder | null;
  /** Conflicts recorded and still waiting for the person's choice. */
  conflicts: SyncConflict[];
}

/** A file both sides changed since the last synced folder. Both versions are
 * kept here, untouched, for the person to choose (#6453); `null` is "no file
 * on this side". */
export interface SyncConflict {
  pageId: string;
  folder: string;
  path: string;
  local: string | null;
  remote: string | null;
  base: string | null;
  /** Why the repository's version cannot be imported as it stands. */
  blocked?: "missing_document" | "invalid_file";
}

export interface PagePushResult {
  /** The folder as the repository now holds it for the non-conflicting
   * paths: the next sync's base. */
  synced: PageFolder;
  /** Files written to the repository. */
  pushed: string[];
  /** Files removed because the page's folder no longer holds them. */
  removed: string[];
  /** Conflicts this push recorded. */
  conflicts: SyncConflict[];
}

/** Push a changed page (#6453): every file whose hash differs from the last
 * synced folder goes to the repository. A file the repository also changed
 * since that folder is a conflict: both versions are recorded and the remote
 * is not overwritten. Files the page's folder no longer holds are removed,
 * unless the repository also changed them since the last synced folder: a
 * file only the remote holds a change for is recorded as a conflict with a
 * null local side, and the remote version is not removed. Pure beyond the
 * repository it is given. */
export async function pushPage(
  repo: PageRemoteRepository,
  folder: string,
  page: SyncablePage,
  state: PageSyncState,
  options: PageSyncOptions = {},
): Promise<PagePushResult> {
  const current = pageFolderFiles(page, options);
  const base = state.synced ?? {};
  const synced: PageFolder = { ...base };
  const pushed: string[] = [];
  const removed: string[] = [];
  const conflicts: SyncConflict[] = [];
  for (const path of Object.keys(current).sort()) {
    const baseHash = sideHash(base[path]);
    if (sideHash(current[path]) === baseHash) continue; // the app did not change this file
    const remote = await repo.readFile(folder, path);
    if (remote !== null && sideHash(remote) !== baseHash) {
      conflicts.push({ pageId: page.pageId, folder, path, local: current[path] ?? null, remote, base: base[path] ?? null });
      continue; // both sides changed: the person chooses, nothing is overwritten
    }
    await repo.writeFile(folder, path, current[path] ?? "");
    synced[path] = current[path] ?? "";
    pushed.push(path);
  }
  for (const path of Object.keys(base).sort()) {
    if (current[path] !== undefined) continue;
    const remote = await repo.readFile(folder, path);
    if (remote === null) continue;
    if (sideHash(remote) !== sideHash(base[path])) {
      // The repository also changed this file since the last sync (a delete
      // the app made, a modify in the repository): both sides acted, the
      // person sees both versions and chooses, nothing is removed (#6453).
      conflicts.push({ pageId: page.pageId, folder, path, local: null, remote, base: base[path] ?? null });
      continue;
    }
    await repo.removeFile(folder, path);
    delete synced[path];
    removed.push(path);
  }
  return { synced, pushed, removed, conflicts };
}

export interface PagePullResult {
  /** The merged folder, the app's plus what the repository changed: the
   * next sync's base, conflicting paths kept at their old base. */
  synced: PageFolder;
  /** Files that came from the repository. */
  pulled: string[];
  /** Files the repository removed and the app did not touch. */
  removed: string[];
  /** Conflicts this pull recorded. */
  conflicts: SyncConflict[];
}

/** Pull the page changed in the repository (#6453): every file whose hash
 * differs from the last synced folder comes into the app's folder. A file
 * the app also changed since that folder is a conflict, recorded as both
 * versions and left as the app holds it. Pure beyond the repository it is
 * given. */
export async function pullPage(
  repo: PageRemoteRepository,
  folder: string,
  pageId: string,
  local: PageFolder,
  state: PageSyncState,
): Promise<PagePullResult> {
  const base = state.synced ?? {};
  const synced: PageFolder = { ...local };
  const pulled: string[] = [];
  const removed: string[] = [];
  const conflicts: SyncConflict[] = [];
  const paths = [...new Set([...Object.keys(base), ...(await repo.listFiles(folder))])].sort();
  for (const path of paths) {
    const remote = await repo.readFile(folder, path);
    const baseHash = sideHash(base[path]);
    if (sideHash(remote) === baseHash) continue; // the repository did not change this file
    if (sideHash(local[path]) !== baseHash) {
      conflicts.push({ pageId, folder, path, local: local[path] ?? null, remote: remote ?? null, base: base[path] ?? null });
      // The path keeps its old base, so the conflict stays visible until the person chooses.
      if (base[path] === undefined) delete synced[path];
      else synced[path] = base[path] ?? "";
      continue; // both sides changed: the app keeps its version, the person chooses
    }
    if (remote === null) {
      delete synced[path]; // removed in the repository, the app did not touch it
      removed.push(path);
      continue;
    }
    synced[path] = remote;
    pulled.push(path);
  }
  return { synced, pulled, removed, conflicts };
}