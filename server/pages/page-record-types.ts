// The page store's record types: what server/pages/published-pages.ts keeps
// for each page. Apart from the store so the modules it was split into
// (page-reach.ts, page-slug.ts, page-data-refresh.ts) read them without
// reading the store back (scripts/testing/madge-cycles.guard.test.ts).
// published-pages.ts and page-data-refresh.ts export them as before.
import type { PageAudience } from "../../shared/page-audience.ts";
import type { PageStateEntry } from "../../shared/page-state.ts";
import type { PageThread } from "../../shared/page-threads.ts";
import type { PageAccess, PageComment, PageInvites, PageKind, PageStatus, PageVersionState, ReaderComment } from "../../shared/published-pages.ts";
import type { ArtifactBounds, ArtifactSource } from "../../shared/artifacts.ts";

/** A page that refreshes itself from a source while private
 * (server/pages/page-source-store.ts, M-20261210-003): what the server
 * re-runs with no model turn, and how often. Its last run and last data are
 * kept beside the index (page-sources.json), not in it. */
export interface PageSelfRefresh {
  source?: ArtifactSource;
  intervalSeconds?: number;
}

export interface PageDataRefreshRecord {
  /** Whether the person set a schedule. */
  enabled: boolean;
  /** Seconds between two refreshes. */
  intervalSeconds: number;
  /** When the declared data last refreshed, or 0 before the first run. */
  at: number;
  /** The person's last data read needs their answer (an Ask first with no
   * answer yet): the schedule stays, nothing more is read until they answer. */
  waiting: boolean;
  /** The last error, masked and cut; "" when the last run went well. */
  error: string;
}

export interface PageVersionRecord {
  actionConsent?: { by: string; fingerprint: string; author: string; at: number };
  n: number;
  kind: PageKind;
  title: string;
  bytes: number;
  createdAt: number;
  state: PageVersionState;
  botId: string;
  /** "person": the page's person wrote this version (their edit). */
  author?: "person";
  /** #3488: SHA-256 (hex) of the stored source. Absent on a version stored
   * before it was recorded until its first source read (recordDigest). */
  sha256?: string;
  /** The source this version re-ran, for a page that refreshes itself:
   * putting the version back puts its source back. */
  selfRefresh?: PageSelfRefresh;
}

export interface PageHistoryEntry {
  at: number;
  action: "propose" | "publish" | "decline" | "access" | "expiry" | "revoke" | "rename" | "edit" | "reader-comments" | "reader-comment" | "reader-comment-approve" | "reader-comment-remove" | "audience" | "pin" | "live" | "keep" | "invite" | "editors" | "bot-share" | "appearance" | "slug";
  version?: number;
  by?: string;
  /** The grants added by this share change, when recorded. */
  addedInvites?: PageInvites;
  addedEditors?: string[];
}

export interface PageRecord {
  /** Once published with named actions, the generic connector stays read-only. */
  namedActionsOnly?: true;
  id: string;
  /** Whose page it is: the conversation's person on an organization server;
   * absent on a one-person server (its owner). */
  ownerId?: string;
  botId: string;
  threadId: string;
  createdAt: number;
  updatedAt: number;
  status: PageStatus;
  access: PageAccess;
  expiresAt: number | null;
  currentVersion: number | null;
  /** The live reading link's id; absent while not published. */
  linkId?: string;
  /** The page's readable slug (#6380). */
  slug?: string;
  versions: PageVersionRecord[];
  history: PageHistoryEntry[];
  /** The person's own name for the page (Rename); else the version's title. */
  title?: string;
  /** The person's review notes. Never served to readers. */
  comments?: PageComment[];
  /** The person lets readers comment (off unless they turn it on). */
  readerComments?: boolean;
  /** Readers' comments: pending until the person approves one. */
  readerNotes?: ReaderComment[];
  /** Who may see this page inside Sagax. Absent means the person only. */
  audience?: PageAudience;
  /** The person's pin in their page list. */
  pinned?: boolean;
  /** The person allows the bot (and their own later edit) to replace the
   * published version. Never set by the bot. Off unless they turn it on. */
  keepUpdated?: boolean;
  /** "own": the look the page was written with. Absent: the application style. */
  appearance?: "own";
  /** #3413: a version that declares a personal data capability was current
   * at some point. Never removed, revoke included (versions are trimmed, so
   * their contents cannot tell it later, and a reader's frame may outlive a
   * revoke): while it is set and the page is shared with anyone but its
   * person, its shared state is read only. */
  personalData?: true;
  /** #3128: the person shares this page in the bot's Library. Everyone who
   * may use the bot reads it and asks the bot to refresh it. Absent means
   * personal, the default. */
  botShared?: boolean;
  dataRefresh?: PageDataRefreshRecord;
  /** The page refreshes itself from a source while private (M-20261210-003). */
  selfRefresh?: PageSelfRefresh;
  /** The page's window: reopened in its own window when Sagax starts, and
   * where it first goes. The person's choice, or the bot's suggestion. */
  window?: { open?: true; bounds?: ArtifactBounds };
  /** A draft scoped to its conversation, with no reading link or audience. */
  conversationOnly?: true;
  /** The people and teams the person invited to read it (Share). */
  invites?: PageInvites;
  /** People who may edit this page besides its person (#1704). */
  editors?: string[];
  /** Annotations of the people who read it (2026-10-28): threads anchored
   * on the page, with replies; seen by everyone who may read it. */
  threads?: PageThread[];
  /** When the page's bot last read its annotations (page context or
   * page_comments): what came after is new to it. */
  botReadAt?: number;
  /** The page's shared state (#1544, shared/page-state.ts): what its
   * script set through window.sagax.page, by key. Erased on revoke. */
  state?: Record<string, PageStateEntry>;
  /** Keys its person made read-only (2026-10-29): nobody writes them. */
  stateLocks?: string[];
}

export type PageError = { ok: false; status: 400 | 404 | 409; error: string; code: string };

/** What a delete answers (PublishedPages.drop): true when the page is gone,
 * false when there was none, or why it stays. A delete takes every version
 * and the live document with it, so text typed since the last version is
 * filed as a version first; when that version is refused (no room, a failed
 * write) the page, its versions and its live files all stay for a retry. */
export type PageDropped = boolean | PageError;

/** What the store asks of the live document several people write
 * (page-session.ts, bound by page-lifecycle.ts). Declared here so
 * published-pages.ts does not import page-session.ts, which reads the store
 * back (scripts/testing/madge-cycles.guard.test.ts). */
export interface PageLiveSessions {
  busy(pageId: string): boolean;
  holds(pageId: string): boolean;
  snapshotAndClose(pageId: string, by?: string): Promise<{ ok: true } | PageError>;
  refreshAccess(pageId: string): void;
}
/** Leads the error of a delete stopped that way; the reason follows it. */
export const PAGE_NOT_DELETED = "This page was not deleted: the text typed in it could not be saved as a version first.";
/** Ends that error: what the Page's person can do alone, and what it costs.
 * A full share is the usual reason, and "delete some first" is no way out
 * of a delete that was just stopped. */
export const PAGE_DELETE_WITHOUT_TEXT = "Its person can clear the live document, which drops that text, then delete the page.";
