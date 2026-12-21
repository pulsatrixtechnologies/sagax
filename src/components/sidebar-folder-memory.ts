import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { AppState } from "@/state/store";

const session = new Map<string, string>();
const changed = "sagax:folder-visibility";
const handled = new WeakSet<NonNullable<AppState["revealThread"]>>();

function read(key: string) {
  try {
    return session.get(key) ?? localStorage.getItem(key) ?? "";
  } catch {
    return session.get(key) ?? "";
  }
}

function choices(raw: string): Map<string, boolean> {
  try {
    const entries: unknown = JSON.parse(raw || "[]");
    return new Map(Array.isArray(entries) ? entries.filter((pair) =>
      Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "boolean") : []);
  } catch {
    return new Map();
  }
}

function subscribe(refresh: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === null) session.clear();
    else session.delete(event.key);
    refresh();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(changed, refresh);
  };
}

function remember(key: string, id: string, open: boolean) {
  const saved = choices(read(key));
  if (saved.get(id) === open) return;
  const raw = JSON.stringify([...saved.set(id, open)]);
  try {
    localStorage.setItem(key, raw);
    session.delete(key);
  } catch {
    session.set(key, raw);
  }
  window.dispatchEvent(new Event(changed));
}

/** Folders start folded except for the current chat. Only navigation overrides a manual fold. */
export function useFolderMemory(owner: string, thread: string | null, folder: string | undefined | null, reveal: AppState["revealThread"]) {
  const key = "sagax.chatFolders.v1." + owner;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  const saved = useMemo(() => choices(raw), [raw]);
  const previous = useRef({ key, thread, folder });
  const moved = previous.current.key !== key || previous.current.thread !== thread || previous.current.folder !== folder;
  const jump = reveal && reveal.threadId === thread && !handled.has(reveal);
  useEffect(() => {
    // A missing task during refresh (null) is not a move out of its folder (undefined).
    if (thread && folder === null) return;
    previous.current = { key, thread, folder };
    if (!thread || !folder) return;
    if (jump && reveal) handled.add(reveal);
    if (moved || jump || !saved.has(folder)) remember(key, folder, true);
  }, [key, thread, folder, moved, jump, reveal, saved]);
  const isOpen = (id: string) => {
    if (thread && folder === id && (moved || jump)) return true;
    return saved.get(id) ?? Boolean(thread && folder === id);
  };
  return { isOpen, toggleFolder: (id: string) => remember(key, id, !isOpen(id)) };
}
