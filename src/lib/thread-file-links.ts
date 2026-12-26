// File names in a bot message that point at a file the conversation touched
// (#file-links): "J'ai créé `pelican-a-velo.html` sur ton bureau" becomes a
// link that opens the file. The source is the thread's file list
// (GET /api/threads/:id/files: what the bot wrote, linked or attached), plus,
// in the desktop app on its own computer, a check that the path exists here
// (a file on ~/Desktop sits outside the workspace the server serves).
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import type { ThreadFile } from "@/lib/chat-files";
import { api } from "@/state/store/api";
import { listenLiveFrames } from "./live-events";
import { desktopOpensPath, looksLikeAbsoluteLocalPath, normalizeLocalPath } from "../../shared/local-path";

export interface ThreadFileLink {
  threadId: string;
  file: ThreadFile;
  /** The absolute path on this computer, when the desktop app can open it
   * here (local app, file exists). */
  localPath?: string;
}

interface Entry {
  files: ThreadFile[];
  citationAccess?: { default: boolean; bots: string[] };
  /** Raw path → absolute local path, or null when not on this computer. */
  local: ReadonlyMap<string, string | null>;
  fetchedAt: number;
  loading: boolean;
}

const EMPTY: Entry = { files: [], local: new Map(), fetchedAt: 0, loading: false };
/** A newer message naming a file the list does not have yet refetches, at
 * most this often per thread. */
const REFRESH_MS = 4_000;

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
let stopWatching: (() => void) | undefined;

function emit(threadId: string) {
  for (const listener of listeners.get(threadId) ?? []) listener();
}

function set(threadId: string, entry: Entry) {
  entries.set(threadId, entry);
  emit(threadId);
}

/** Tests and sign-out. */
export function resetThreadFileLinks() {
  entries.clear();
  for (const threadId of listeners.keys()) emit(threadId);
}

/** Read a conversation's list again (a grant may have changed) while what is
 * known stays shown: a failed read leaves it as it was. A read still in flight
 * from before is dropped, since its entry is replaced. */
function refresh(threadId: string) {
  const entry = entries.get(threadId);
  if (!entry) return;
  entries.set(threadId, { ...entry, loading: false });
  void load(threadId);
}

/** An activity's detail moved (a write ended, the run changed status): read
 * its conversation's cached list again, so a file just written links without
 * reopening. A first read still in flight is left to land. */
export function useRereadThreadFiles(threadId: string | undefined, revision: string) {
  const seen = useRef("");
  useEffect(() => {
    if (!threadId || !revision) return;
    const moved = seen.current !== "";
    seen.current = revision;
    if (moved || !entries.get(threadId)?.loading) refresh(threadId);
  }, [threadId, revision]);
}

function refreshAll() {
  for (const threadId of entries.keys()) refresh(threadId);
}

/** The path spelling the rules below read (shared/local-path.ts). */
const normalize = normalizeLocalPath;

function basename(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

/** Absolute path on this computer (#5393): one rule, shared with the plain-path
 * scanner (shared/local-path.ts), so the chat never grows a second one. */
export { looksLikeAbsoluteLocalPath };

/** A word the bot could mean as a file: one token with an extension, or a
 * path. Keeps prose, commands and identifiers like `useState` out. Absolute
 * local paths may contain spaces (#5393). */
export function looksLikeFileName(text: string): boolean {
  const value = text.trim();
  if (looksLikeAbsoluteLocalPath(value)) return true;
  if (!value || value.length > 1024 || /\s/.test(value) || /^[a-z][a-z\d+.-]*:\/\//i.test(value) && !/^file:\/\//i.test(value)) return false;
  if (/[<>|*?"`$]/.test(value)) return false;
  return /\.[A-Za-z0-9]{1,8}$/.test(value) || /[\\/]/.test(value) && /[^\\/]$/.test(value);
}

/** Desktop app, on its own computer (not paired to another server). */
function localBridge() {
  const ogb = typeof window === "undefined" ? undefined : window.ogb;
  if (!ogb || ogb.remoteClient?.active || !ogb.openLocalFile || !ogb.localFilesExist) return undefined;
  return ogb;
}

/** A path a bot cited that the desktop app opens itself, on its own computer:
 * absolute or under the home folder (`~/Desktop/x.svg`, M-20261210-026). */
export function canOpenLocalPath(path: string): boolean {
  return Boolean(localBridge()) && desktopOpensPath(path.trim());
}

/** Can this path be checked on this computer: absolute or under the home folder. */
function locallyCheckable(path: string): boolean {
  return /^(?:\/|~[\\/]|[a-zA-Z]:[\\/])/.test(path);
}

/** Pure lookup: the thread file a name or path in a message means. Exact path
 * first, then a path ending with it, then the bare name; the latest touch
 * wins. Uploads stay out: the person's own file is not "the bot made this". */
export function matchThreadFile(text: string, files: readonly ThreadFile[]): ThreadFile | null {
  const wanted = normalize(text);
  if (!wanted) return null;
  const tail = wanted.replace(/^~\//, "");
  const bare = !tail.includes("/");
  const candidates = files.filter((file) => file.source !== "upload").sort((a, b) => b.at - a.at);
  const paths = (file: ThreadFile) => [normalize(file.path), ...(file.localPath ? [normalize(file.localPath)] : [])];
  return candidates.find((file) => paths(file).includes(wanted))
    ?? candidates.find((file) => paths(file).some((path) => path.endsWith(`/${tail}`) || path.replace(/^~\//, "") === tail))
    ?? (bare ? candidates.find((file) => basename(normalize(file.path)) === tail || basename(normalize(file.name)) === tail) : undefined)
    ?? null;
}

async function load(threadId: string) {
  const current = entries.get(threadId) ?? EMPTY;
  if (current.loading) return;
  const pending = { ...current, loading: true, fetchedAt: Date.now() };
  set(threadId, pending);
  // A failed read keeps the list and the access already known, as before.
  let files: ThreadFile[] = current.files;
  let citationAccess = current.citationAccess;
  try {
    const response = await api<Pick<Entry, "files" | "citationAccess">>(`/api/threads/${encodeURIComponent(threadId)}/files`);
    files = response.files ?? [];
    citationAccess = response.citationAccess;
  } catch {
    // Offline: names stay what they were.
  }
  if (entries.get(threadId) !== pending) return;
  const local = new Map(current.local);
  const bridge = localBridge();
  if (bridge) {
    const ask = [...new Set(files.flatMap((file) => [file.localPath, file.path]).filter((path): path is string => Boolean(path) && locallyCheckable(path!) && !local.has(path!)))];
    if (ask.length) {
      try {
        const found = await bridge.localFilesExist!(ask);
        ask.forEach((path, index) => local.set(path, found[index] ?? null));
      } catch {
        // Bridge refused: only server-served files link.
      }
    }
  }
  if (entries.get(threadId) === pending) set(threadId, { files, local, citationAccess, fetchedAt: Date.now(), loading: false });
}

function subscribe(threadId: string, listener: () => void) {
  let set = listeners.get(threadId);
  if (!set) listeners.set(threadId, set = new Set());
  set.add(listener);
  stopWatching ??= listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind === "config") {
        refreshAll();
      } else if (frame.kind === "message" && frame.message.role === "bot" && frame.message.from?.botId) {
        const access = entries.get(frame.threadId)?.citationAccess;
        if (access && !access.default && !access.bots.includes(frame.message.from.botId)) refresh(frame.threadId);
      }
    },
    onMissedFrames: refreshAll,
  });
  return () => {
    set!.delete(listener);
    if (set!.size === 0) {
      listeners.delete(threadId);
      entries.delete(threadId);
    }
    if (!listeners.size) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

/** Resolve a file name from an entry: linked when the server serves it or
 * the desktop app finds it on this computer. */
export function resolveThreadFileLink(threadId: string, text: string, entry: Pick<Entry, "files" | "local"> = entries.get(threadId) ?? EMPTY): ThreadFileLink | null {
  const file = matchThreadFile(text, entry.files);
  if (!file) return null;
  const localPath = localBridge() ? (file.localPath && entry.local.get(file.localPath)) || entry.local.get(file.path) || undefined : undefined;
  if (!file.available && !localPath) return null;
  return { threadId, file, ...(localPath ? { localPath } : {}) };
}

/** The file link a code span or href means, or null to render it as is.
 * Fetches the thread's list on first use; a miss refetches (throttled) so a
 * file written this turn links as soon as the message shows. `known` skips
 * the prose filter for a text already known to be a file's path. */
export function useThreadFileLink(threadId: string | undefined, text: string, known = false): ThreadFileLink | null {
  const candidate = Boolean(threadId) && (known || looksLikeFileName(text));
  const entry = useThreadFilesEntry(candidate ? threadId : undefined);
  const link = candidate ? resolveThreadFileLink(threadId!, text, entry) : null;
  useEffect(() => {
    if (!candidate || link || entry.loading) return;
    if (Date.now() - entry.fetchedAt < REFRESH_MS) return;
    void load(threadId!);
  }, [candidate, threadId, link, entry]);
  return link;
}

/** Share the file-link cache while the composer has an active @ query: the
 * files of every thread of the conversation on screen, each with its thread. */
export function useMentionFiles(threadIds: readonly string[]): Array<ThreadFile & { threadId: string }> {
  const key = threadIds.join("\n");
  const ids = useMemo(() => key ? key.split("\n") : [], [key]);
  const subscribeThreads = useCallback((listener: () => void) => {
    const stops = ids.map((id) => subscribe(id, listener));
    return () => { for (const stop of stops) stop(); };
  }, [ids]);
  // one snapshot for all of them, the same array until one entry changes
  const last = useRef<Entry[]>([]);
  const snapshot = () => {
    const next = ids.map((id) => entries.get(id) ?? EMPTY);
    if (next.length !== last.current.length || next.some((entry, index) => entry !== last.current[index])) last.current = next;
    return last.current;
  };
  const found = useSyncExternalStore(subscribeThreads, snapshot, snapshot);
  useEffect(() => {
    for (const id of ids) if (Date.now() - (entries.get(id) ?? EMPTY).fetchedAt >= REFRESH_MS) void load(id);
  }, [ids, found]);
  return useMemo(() => found.flatMap((entry, index) => entry.files.map((file) => ({ ...file, threadId: ids[index]! }))), [found, ids]);
}

function useThreadFilesEntry(threadId: string | undefined) {
  const subscribeThread = useCallback(
    (listener: () => void) => (threadId ? subscribe(threadId, listener) : () => undefined),
    [threadId],
  );
  return useSyncExternalStore(subscribeThread, () => threadId ? entries.get(threadId) ?? EMPTY : EMPTY, () => EMPTY);
}

/** A room citation follows the author's choice for this reader, even on desktop.
 * Only a refusal the server sent hides a link: no answer (an older server that
 * never sends citationAccess, a list not read yet) leaves it, since the server
 * rechecks every download. */
export function useThreadCitationAccess(threadId: string, botId: string | undefined, messageId: string, filePath: string): boolean {
  const entry = useThreadFilesEntry(threadId);
  useEffect(() => {
    if (!entry.fetchedAt && !entry.loading) void load(threadId);
  }, [threadId, entry]);
  const access = entry.citationAccess;
  return !access || access.default || Boolean(botId && access.bots.includes(botId))
    || entry.files.some((file) => file.source === "attachment" && file.messageId === messageId && file.path === filePath);
}

/** Absolute local paths written as inline code (#5393), even when the
 * conversation's file list does not name them and even with spaces. The
 * desktop app offers Open / Show in Finder; a missing path is reported on
 * click. */
const absoluteLocal = new Map<string, string | null>();
const absoluteListeners = new Set<() => void>();
const absoluteProbing = new Set<string>();

function emitAbsolute() {
  for (const listener of absoluteListeners) listener();
}

async function probeAbsolute(path: string) {
  if (absoluteLocal.has(path) || absoluteProbing.has(path)) return;
  const bridge = localBridge();
  if (!bridge) {
    absoluteLocal.set(path, null);
    emitAbsolute();
    return;
  }
  absoluteProbing.add(path);
  try {
    const found = await bridge.localFilesExist!([path]);
    absoluteLocal.set(path, found[0] ?? null);
  } catch {
    absoluteLocal.set(path, null);
  } finally {
    absoluteProbing.delete(path);
    emitAbsolute();
  }
}

/** Tests. */
export function resetAbsoluteLocalPaths() {
  absoluteLocal.clear();
  absoluteProbing.clear();
}

function absoluteLink(path: string, localPath: string): ThreadFileLink {
  const name = basename(normalize(path));
  return {
    threadId: "",
    file: { id: `local:${path}`, messageId: "", source: "written", path, name, at: 0, size: null, available: true, localPath },
    localPath,
  };
}

/** An absolute local path the desktop app can open here (#5393). */
export function useLocalAbsoluteFileLink(text: string): ThreadFileLink | null {
  const path = text.trim();
  const candidate = looksLikeAbsoluteLocalPath(path) && Boolean(localBridge());
  const subscribeAbsolute = useCallback(
    (listener: () => void) => {
      if (!candidate) return () => undefined;
      absoluteListeners.add(listener);
      return () => { absoluteListeners.delete(listener); };
    },
    [candidate],
  );
  const resolved = useSyncExternalStore(
    subscribeAbsolute,
    () => (candidate ? absoluteLocal.get(path) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (!candidate || absoluteLocal.has(path)) return;
    void probeAbsolute(path);
  }, [candidate, path]);
  if (!candidate) return null;
  // Probed and present: the expanded absolute path. Not probed yet, or
  // missing: still offer the link so a click reports missing through
  // reveal/open (OutsideWorkspaceFile does the same).
  return absoluteLink(path, typeof resolved === "string" ? resolved : path);
}
