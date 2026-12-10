// The Library tab's model: a conversation's files, its bot's artifacts and
// the pages it made for this person in one list, the pinned ones first, the rest grouped by how recent they are.
// A file is pinned on the server per conversation (POST
// /api/threads/:id/files/:fileId/pin); an artifact's pin is its favorite
// flag, which the server already keeps per bot.
import type { ThreadFile } from "./chat-files";
import type { ArtifactSummary } from "../../shared/artifacts";
import { withoutListedPages } from "../../shared/page-catalog";
import type { PublishedPageSummary } from "../../shared/published-pages";

export type LibraryItem =
  | { kind: "file"; key: string; at: number; pinned: boolean; file: ThreadFile }
  /** A former artifact (D-20261209-036): a page drawn by the artifact's own
   * frame; its pin is the artifact's favorite flag. */
  | { kind: "artifact"; key: string; at: number; pinned: boolean; artifact: ArtifactSummary }
  /** A page the bot made for this person (2026-10-28): its pin is the page's. */
  | { kind: "page"; key: string; at: number; pinned: boolean; page: PublishedPageSummary };

export const LIBRARY_PERIODS = ["today", "thisWeek", "older"] as const;
export type LibraryPeriod = (typeof LIBRARY_PERIODS)[number];

export interface LibraryGroups {
  pinned: LibraryItem[];
  /** Only the periods that have something in them, newest period first. */
  periods: { id: LibraryPeriod; items: LibraryItem[] }[];
}

const WEEK_MS = 7 * 24 * 3_600_000;

/** One list (D-20261209-036): a former artifact comes in the page list
 * (`page.artifact`, the catalogue) or on its own (`artifacts`), and is one
 * row either way, never two. */
export function libraryItems(files: readonly ThreadFile[] | null, artifacts: readonly ArtifactSummary[] | null, pages: readonly PublishedPageSummary[] | null = null): LibraryItem[] {
  const listed = pages ?? [];
  const former = [...listed.flatMap((page) => (page.artifact ? [page.artifact] : [])), ...withoutListedPages(artifacts ?? [], listed)];
  return [
    ...listed.filter((page) => !page.artifact).map((page): LibraryItem => ({ kind: "page", key: `page:${page.id}`, at: page.updatedAt, pinned: page.pinned === true, page })),
    ...(files ?? []).map((file): LibraryItem => ({ kind: "file", key: file.threadId ? `file:${file.threadId}:${file.id}` : `file:${file.id}`, at: file.at, pinned: file.pinned === true, file })),
    ...former.map((artifact): LibraryItem => ({ kind: "artifact", key: `artifact:${artifact.id}`, at: artifact.updatedAt, pinned: artifact.favorite === true, artifact })),
  ];
}

/** A group's Library (#5396): artifacts of its open conversations, plus every
 * favorite or popped artifact of its bots even when that conversation is gone.
 * `botIds` keeps favorites, popped and bot-scoped rows to members of the group. */
export function artifactsKeptForThreads(
  artifacts: readonly ArtifactSummary[],
  threadIds: ReadonlySet<string>,
  botIds?: ReadonlySet<string>,
): ArtifactSummary[] {
  return artifacts.filter((artifact) => {
    if (artifact.threadId !== undefined && threadIds.has(artifact.threadId)) return true;
    const keepAlive = artifact.favorite || artifact.popped || artifact.threadId === undefined;
    if (!keepAlive) return false;
    return !botIds || botIds.has(artifact.botId);
  });
}

/** Older shows this many rows first; "Show more" reveals the rest. */
export const OLDER_PREVIEW = 5;

/** Pinned items on top; the rest by period (today, the last 7 days, then
 * older), each newest first. Today is the calendar day in the person's time
 * zone; "this week" is the rest of the last 7 days. */

function libraryLabel(item: LibraryItem): string {
  switch (item.kind) {
    case "file": return item.file.name;
    case "artifact": return item.artifact.title;
    case "page": return item.page.title;
  }
}

export function groupLibraryItems(items: readonly LibraryItem[], now: number): LibraryGroups {
  // Same timestamp: the visible name, then the key. A per-run id must not reorder the list.
  const newest = (a: LibraryItem, b: LibraryItem) => b.at - a.at || libraryLabel(a).localeCompare(libraryLabel(b)) || a.key.localeCompare(b.key);
  const sorted = [...items].sort(newest);
  const pinned = sorted.filter((item) => item.pinned);
  const rest = sorted.filter((item) => !item.pinned);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = rest.filter((item) => item.at >= startOfToday.getTime());
  const thisWeek = rest.filter((item) => item.at < startOfToday.getTime() && now - item.at < WEEK_MS);
  const older = rest.filter((item) => now - item.at >= WEEK_MS);
  return {
    pinned,
    periods: [
      ...(today.length ? [{ id: "today" as const, items: today }] : []),
      ...(thisWeek.length ? [{ id: "thisWeek" as const, items: thisWeek }] : []),
      ...(older.length ? [{ id: "older" as const, items: older }] : []),
    ],
  };
}
