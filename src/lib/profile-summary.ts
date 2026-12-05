// My profile's figures that no store of the app already holds (#6179): the memory counts and, on a server without an
// organization, the person's own computers and paired phones, from the read-only summary route
// (shared/profile-summary.ts, GET /api/me/profile-summary). A server from before the route answers "no route": the
// sections then show their "Open" pill without a figure, never an error.
//
// The newest pinned note is the app's own: pins are kept in the browser (the Memory page's list), never on the
// server, so the profile names the first pin by reading its source the way the Memory page does.
import { useEffect, useState } from "react";

import { PROFILE_SUMMARY_PATH, type ProfileSummary } from "../../shared/profile-summary";
import {
  browseBotSource, browsePerspicax, browseTeamSource, fetchMemoryManagerSources, type MemoryBrowse, type MemoryManagerSource,
} from "@/lib/memory-manager";
import { noteServerFeature, serverFeature } from "@/lib/server-features";
import { featureMissingOnServer } from "@/lib/server-route";
import { api } from "@/state/store";

export type { ProfileSummary };

/** "missing": the server has no summary (an older one), or it could not be read now. */
export type ProfileSummaryRead = { status: "loading" } | { status: "ready"; summary: ProfileSummary } | { status: "missing" };

function isSummary(value: unknown): value is ProfileSummary {
  const memory = value && typeof value === "object" ? Reflect.get(value, "memory") : undefined;
  return Boolean(memory) && typeof memory === "object" && typeof Reflect.get(memory as object, "notes") === "number";
}

/** The summary, or null where the server has none or could not answer. */
export async function loadProfileSummary(request: (path: string) => Promise<unknown> = api): Promise<ProfileSummary | null> {
  if (serverFeature("profileSummary") === "no") return null;
  try {
    const answer = await request(PROFILE_SUMMARY_PATH);
    if (!isSummary(answer)) return null;
    noteServerFeature("profileSummary", true);
    return answer;
  } catch (error) {
    featureMissingOnServer("profileSummary", error);
    return null;
  }
}

/** Read once when the profile shows. */
export function useProfileSummary(): ProfileSummaryRead {
  const [read, setRead] = useState<ProfileSummaryRead>({ status: "loading" });
  useEffect(() => {
    let live = true;
    void loadProfileSummary().then((summary) => {
      if (live) setRead(summary ? { status: "ready", summary } : { status: "missing" });
    });
    return () => { live = false; };
  }, []);
  return read;
}

/** A pinned note as the profile names it. `key` is the Memory page's own key (`<source id>|<note id>`). */
export interface PinnedNote {
  key: string;
  title: string;
  /** The memory it lives in, as the Memory page names it ("Ada", a team). */
  source: string;
  updatedAt?: number;
}

function browseSource(source: MemoryManagerSource): Promise<MemoryBrowse> | null {
  if (source.kind === "bot") return source.botId ? browseBotSource(source.botId) : null;
  if (source.kind === "team") return browseTeamSource(source.section ?? "");
  return browsePerspicax();
}

/** The newest pin (the first of the list) as a note the person can read; null without a pin, or when its note or its
 * source is gone. Two reads at most: the sources, then the one source the pin lives in. */
export async function newestPinnedNote(pins: readonly string[], read: { sources: typeof fetchMemoryManagerSources; browse: typeof browseSource } = { sources: fetchMemoryManagerSources, browse: browseSource }): Promise<PinnedNote | null> {
  const key = pins[0];
  if (!key) return null;
  const cut = key.indexOf("|");
  if (cut <= 0) return null;
  try {
    const { sources } = await read.sources();
    const source = sources.find((candidate) => candidate.id === key.slice(0, cut));
    const listing = source ? await read.browse(source) : null;
    const note = listing?.notes.find((row) => row.id === key.slice(cut + 1));
    if (!source || !note) return null;
    return { key, title: note.title, source: source.name, ...(note.updatedAt ? { updatedAt: note.updatedAt } : {}) };
  } catch {
    return null;
  }
}

/** The newest pinned note, read once when the profile shows; null until it is known, or when nothing is pinned. */
export function useNewestPinnedNote(pins: readonly string[]): PinnedNote | null {
  const [note, setNote] = useState<PinnedNote | null>(null);
  const first = pins[0] ?? "";
  useEffect(() => {
    let live = true;
    if (!first) { setNote(null); return; }
    void newestPinnedNote([first]).then((found) => { if (live) setNote(found); });
    return () => { live = false; };
  }, [first]);
  return note;
}
