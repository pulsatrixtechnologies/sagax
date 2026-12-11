// About opens the same dialog. A tiny bus keeps that
// call out of the store and out of prop drilling.

/** "current" is the running version's long notes. "browse" adds the version
 * picker. "highlights" is one page per highlighted change, when the notes
 * carry any. */
export type ReleaseNotesMode = "current" | "browse" | "highlights";

/** The sidebar card opens the pages when this version has highlights, and the long notes otherwise. */
export function releaseNotesOpenMode(highlightCount: number): ReleaseNotesMode {
  return highlightCount > 0 ? "highlights" : "current";
}

type ReleaseNotesListener = (mode: ReleaseNotesMode) => void;

const listeners = new Set<ReleaseNotesListener>();

export function requestReleaseNotes(mode: ReleaseNotesMode = "current"): void {
  for (const listener of listeners) listener(mode);
}

export function subscribeReleaseNotes(listener: ReleaseNotesListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
