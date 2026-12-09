import { useSyncExternalStore } from "react";
import type { OpenArtifactDetail } from "./artifact-events";
import type { OpenPage } from "./open-page";

type LibraryPage =
  | ({ kind: "page" } & OpenPage)
  | ({ kind: "artifact" } & OpenArtifactDetail)
  | { kind: "reader"; title: string; path: string };

let current: LibraryPage | null = null;
const listeners = new Set<() => void>();

export function setLibraryPage(page: LibraryPage | null): void {
  current = page;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLibraryPage(): LibraryPage | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
