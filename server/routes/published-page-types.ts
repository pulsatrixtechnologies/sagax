// The option shapes of the published-page routes, in a leaf file so that
// published-pages.ts and the files it splits out (extras, list, thumbnail) do
// not import each other.
import type { IncomingMessage, ServerResponse } from "node:http";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { PageLive } from "../pages/page-live.ts";
import type { PageSessions } from "../pages/page-session.ts";
import type { ThumbnailCapture } from "../pages/page-thumbnails.ts";
import type { PageViewer } from "../pages/published-page-access.ts";
import type { PageRecord, PublishedPages } from "../pages/published-pages.ts";
import type { ReaderAssets } from "../pages/published-pages-render.ts";

export interface PublicPageOptions {
  pages: PublishedPages | null;
  captureThumbnail?: ThumbnailCapture;
  viewer(req: IncomingMessage): PageViewer;
  /** A paired app authenticates the wrapper; its iframe has no bearer header. */
  previewSessions?: {
    fromRequest(req: IncomingMessage): { id: string; viewer: NonNullable<PageViewer> } | null | undefined;
    viewerForFrame(id: string): PageViewer;
  };
  /** The banner's names: the bot, and the person it published for. */
  names(page: PageRecord): { botName: string; personName: string };
  /** False when the page's person was disabled or deleted: nothing of theirs
   * is served. Absent: always active. */
  ownerActive?(page: PageRecord): boolean;
  /** Whether a viewer a ticket carries is still a person allowed in (not
   * disabled), for frames on the separate origin, which see no cookie. */
  viewerActive?(viewer: PageViewer): boolean;
  /** The host of SAGAX_PAGES_ORIGIN when it is set, used or not: that host
   * never serves the app. */
  pagesHost?: string | null;
  /** This app's public origin when it is known (organization public origin
   * or custom domain): the wrapper's frame-src names it, with its scheme,
   * whenever the request came in on that host. */
  appOrigin?: URL | null;
  /** SAGAX_PAGES_ORIGIN and this app's own origin (the frames' only
   * ancestor), when both are known: frames are then served there only. */
  separate?: { pagesOrigin: URL; appOrigin: URL } | null;
  /** Secret-shaped text out of a reader's comment (default: redactSecretsInText). */
  redact?(text: string): string;
  /** The teams a person is in (team ids), for pages shared with a team. */
  teamsOf?(principalId: string): readonly string[];
  /** The built tags of the reader's bar (readerAssetsFrom), or null: the bar
   * then shows the title and the notice without its actions. */
  readerAssets?(): ReaderAssets | null;
  /** A signed-in reader's name, as the bar shows it. */
  personName?(principalId: string): string;
  /** #3128: whether a person may use a bot (its shared pages read for them). */
  mayUseBot?(principalId: string, botId: string): boolean;
  /** Where a reader who is not signed in signs in and comes back to this
   * reading link (an organization server's web sign-in), or nothing. */
  signInPath?(viewPath: string): string | undefined;
  /** The bot that published the page, as the bar draws its mascot
   * (2026-10-29): its color and its character; null when it is gone. */
  bot?(page: PageRecord): { color: string; look?: unknown } | null;
  /** A reader not signed in changed the page's shared state: every open
   * bar reads it again (PageLive.stateChanged). */
  stateChanged?(pageId: string): void;
  /** A page that refreshes itself (page-source-store.ts): its source's last
   * data as stored, for its frame's data bridge (its person's and every
   * reader's it is shared with, D-20261210-033). Reads; never runs it. */
  sourceData?(page: PageRecord): { value: unknown; at: number } | null;
  /** A reading link's own stream on its page (PageLive.joinLink,
   * D-20261211-002); null when the page has too many. Returns how to leave. */
  linkLive?(pageId: string, res: ServerResponse): (() => void) | null;
}

export interface PublishedPageRouteDeps {
  pages: PublishedPages;
  /** The person's principal id on an organization server; undefined for the
   * owner of a one-person server (who manages every page). */
  owner(auth: RequestAuth): string | undefined;
  /** False for a caller that is no person: a bot's shell on a shared
   * server, or on a one-person server a paired session that is not the
   * computer's owner (computerOwner in server/index.ts). */
  isPerson(auth: RequestAuth): boolean;
  mayConsentActions?(auth: RequestAuth): boolean;
  /** Where links point: the server's public address, else the request's. */
  origin(req: IncomingMessage): string;
  reachable(origin: string): boolean;
  /** An organization admin (the admin routes below). */
  isAdmin?(auth: RequestAuth): boolean;
  /** 2026-10-19: whether this caller may act on this person's page (a
   * person an admin gave people.manage never revokes an admin's). */
  mayActOn?(auth: RequestAuth, ownerPrincipalId: string): boolean;
  /** Write an admin activity row (category security) for an admin's act. */
  audit?(auth: RequestAuth, req: IncomingMessage, row: { action: string; target: { kind: string; id: string; name?: string } }): void;
  /** Secret-shaped text out of a person's edit before storage (as for a
   * bot's proposal). Absent: kept as typed. */
  redact?(text: string): string;
  now?(): number;
  /** Annotations: the signed-in reader this caller is (a person of the
   * organization, or a one-person server's owner), or null. */
  reader?(auth: RequestAuth): PageViewer;
  /** The teams a person is in, for pages shared with a team. */
  teamsOf?(principalId: string): readonly string[];
  /** #3128: whether a person may use a bot (its shared pages read for them). */
  mayUseBot?(principalId: string, botId: string): boolean;
  /** #3128: whether the caller may remove a page someone shared (its creator, the bot's owner). */
  mayRemoveShared?(auth: RequestAuth, page: PageRecord): boolean;
  /** A person's name, for "Shared by". */
  personName?(principalId: string): string;
  /** Names for the people and bots in a page's threads (by id). */
  names?(ids: readonly string[]): Record<string, string>;
  /** False when the page's person was disabled or deleted. */
  ownerActive?(page: PageRecord): boolean;
  /** Who has a page open, and its annotations as they change. */
  live?: PageLive;
  /** The live document several people write. Absent: the routes that touch
   * it (POST /versions, revoke, delete) are as they were. */
  sessions?: Pick<PageSessions, "openCount" | "commitAlone" | "clear" | "join" | "snapshotAndClose"> & PageSessionAccess;
  /** Someone other than the page's person commented or replied: tell its
   * person (a notification). */
  onComment?(input: { page: PageRecord; by: string; text: string; reply: boolean }): void;
}

/** What the page routes need of the live document to keep who may write in
 * step with the editors list (page-session.ts's PageSessions). Structural,
 * so no route file imports the session module; every method is optional, so
 * a server with no live document is as it was. */
export interface PageSessionAccess {
  /** After the editors list changed: a person who may no longer write
   * leaves the live room at once. */
  refreshAccess?(pageId: string): void;
  /** POST /versions right now: its queued turn re-reads the Page and checks
   * the viewer's edit rights on it (a removal that landed while the body was
   * read refuses the save). The edit runs on the record this turn read. */
  commitAlone?<T extends { ok: true } | PageSessionRefusal>(pageId: string, edit: (page: PageRecord) => T, viewer?: PageViewer): Promise<T | PageSessionRefusal>;
}

/** A store refusal a session commit can hand back. */
export interface PageSessionRefusal {
  ok: false;
  status: 400 | 404 | 409;
  error: string;
  code: string;
}
