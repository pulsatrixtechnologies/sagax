// The Inbox as a full page (#11389, M-20261230-086; J-112 A): the address it
// lives at, and where its Back goes. The page is the tray's own list on a
// wider sheet (src/components/approvals/InboxPage.tsx): same data, same cards.
//
// `#inbox/page?tab=…&scope=…&bot=…&kind=…&risky=1&q=…&open=<request>`, the
// defaults left out. The address stays while the page is shown, so a reload, a
// link and the browser's Back work; the filters replace it, opening a request
// on a phone adds a step.
import { inboxFilterParams, parseInboxFilters, type InboxFilters } from "../../shared/approvals-inbox";
import { openPlace, placeExists } from "@/lib/place-history";
import type { Action, AppState } from "@/state/store";

const PAGE = /^#inbox\/page\/?(?:\?(.*))?$/s;
/** A request's key is `thread:request`; anything longer is no key of ours. */
const KEY_MAX = 400;

export function inboxPageHash(filters: InboxFilters, key: string | null): string {
  const params = inboxFilterParams(filters);
  if (key) params.set("open", key);
  const query = params.toString();
  return `#inbox/page${query ? `?${query}` : ""}`;
}

export function parseInboxPageHash(hash: string): { filters: InboxFilters; key?: string } | null {
  const match = PAGE.exec(hash);
  if (!match) return null;
  const params = new URLSearchParams(match[1] ?? "");
  const key = params.get("open");
  return { filters: parseInboxFilters(params), ...(key && key.length <= KEY_MAX ? { key } : {}) };
}

type PageLocation = Pick<Location, "hash" | "pathname" | "search">;
type PageHistory = Pick<History, "pushState" | "replaceState" | "state" | "back">;

/** What our own steps leave in the browser's history: the page was opened over
 * another screen of the app, so Back returns there. */
interface PageStep { inboxPage: "page" | "request" }
const stepOf = (history: PageHistory): PageStep["inboxPage"] | undefined => (history.state as Partial<PageStep> | null)?.inboxPage;

/** Writes where the page stands. Entering the page is a step, and so is
 * opening a request when it takes the list's place (`step`). */
export function writeInboxAddress(hash: string, step: boolean, loc: PageLocation = location, history: PageHistory = window.history): void {
  if (loc.hash === hash) return;
  const url = `${loc.pathname}${loc.search}${hash}`;
  try {
    if (!parseInboxPageHash(loc.hash)) history.pushState({ inboxPage: "page" }, "", url);
    else if (step) history.pushState({ inboxPage: "request" }, "", url);
    else history.replaceState(history.state, "", url);
  } catch { /* a browser that limits history writes: the page still works */ }
}

/** Goes back one of our own steps; false when this step is not ours (a link, a
 * reload in a new tab): the caller moves by itself. */
export function stepBackInboxAddress(from: PageStep["inboxPage"], history: PageHistory = window.history): boolean {
  if (stepOf(history) !== from) return false;
  history.back();
  return true;
}

/** The page left the screen by another way (a bot, a menu): its address goes with it. */
export function clearInboxAddress(loc: PageLocation = location, history: PageHistory = window.history): void {
  if (!parseInboxPageHash(loc.hash)) return;
  try { history.replaceState(null, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
}

// Where the person was before the page: a place of the visit history's own kind.
let origin = "";

export function rememberInboxOrigin(place: string): void {
  origin = place;
}

/** Back from the page: the page it was opened over, else the conversation. */
export function leaveInboxPage(dispatch: (action: Action) => void, state: AppState, threads: boolean): void {
  // the conversation is still the selected one: showing it moves nothing
  if (!origin || origin.startsWith('{"at":"chat"') || !placeExists(state, origin)) dispatch({ type: "showChat" });
  else openPlace(dispatch, state, origin, threads);
}
