// The common domain of link-shared pages (#6380): the operator's
// SAGAX_PAGES_ORIGIN, the domain the page frames already live on, also opens
// the reading addresses of pages shared with anyone who has the link, each by
// its own name. Off unless SAGAX_PAGES_PUBLIC_LINKS=1. No session is read
// there, so an org or private page answers the same 404 as a missing one,
// and those keep the app's address, where signing in is.
import type { IncomingMessage, ServerResponse } from "node:http";

import { PAGE_LINK_DATA_PREFIX, PAGE_LINK_LIVE_PREFIX } from "../../shared/page-reader.ts";
import { STATE_PREFIX } from "../../shared/page-state.ts";
import { PAGE_COMMENT_PREFIX, PAGE_VIEW_PREFIX, type PagesPolicy } from "../../shared/published-pages.ts";
import { serveStaticUi } from "../static-ui.ts";
import type { PageRecord } from "./page-record-types.ts";
import { publicLinkPage } from "./pages-policy.ts";

/** The common domain in force, read on each request: null while the operator
 * has not turned it on, or while the pages origin is not separated (the app's
 * own origin unknown, or the same). */
export function commonDomainFromEnv(env: NodeJS.ProcessEnv, separation: () => { pagesOrigin: URL } | null): () => string | null {
  const on = env.SAGAX_PAGES_PUBLIC_LINKS?.trim() === "1";
  return () => (on ? separation()?.pagesOrigin.origin ?? null : null);
}

/** The origin of a page's public address, or null: the app's own. */
export function commonOriginOf(page: Pick<PageRecord, "access">, policy: PagesPolicy, common: string | null): string | null {
  return common && publicLinkPage(page, policy) ? common : null;
}

const READING_PREFIXES = [PAGE_VIEW_PREFIX, PAGE_COMMENT_PREFIX, STATE_PREFIX, PAGE_LINK_LIVE_PREFIX, PAGE_LINK_DATA_PREFIX];
// the built files of the reader's bar: one flat name, never a path
const ASSET = /^\/assets\/[\w-][\w.~-]*\.(?:js|css|woff2|svg|png)$/;

/** What serving there reads of the routes' options. Declared here: the store
 * imports this module, so it cannot import the route types. */
export interface CommonDomainOptions {
  commonDomain?: string | null;
  separate?: object | null;
  staticDir?: string | null;
  viewer(req: IncomingMessage): unknown;
  previewSessions?: object;
  signInPath?(viewPath: string): string | undefined;
}

/** A request on the pages origin that reading a link-shared page needs: a
 * reading path (answered by `read`, as a reader who is not signed in) or a
 * built file of the reader's bar. False: not one of them. */
export function serveOnCommonDomain<Options extends CommonDomainOptions>(options: Options, res: ServerResponse, path: string, method: string,
  read: (anonymous: Options) => boolean): boolean {
  if (!options.commonDomain || !options.separate) return false;
  if (ASSET.test(path) && (method === "GET" || method === "HEAD")) {
    return serveStaticUi(res, options.staticDir ?? null, path, { fallback: false });
  }
  if (!READING_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  return read({ ...options, viewer: () => null, previewSessions: undefined, signInPath: undefined });
}
