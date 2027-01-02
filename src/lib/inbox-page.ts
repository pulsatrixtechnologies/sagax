// The Inbox as a full page (#11389, M-20261230-086; J-112 A): the address it
// lives at, and where its Back goes. The page is the tray's own list on a
// wider sheet (src/components/approvals/InboxPage.tsx): same data, same cards.
//
// `#inbox/page?tab=…&scope=…&bot=…&kind=…&risky=1&q=…&open=<request>`, the
// defaults left out. The address stays while the page is shown, so a reload, a
// link and the browser's Back work.
//
// One model of the browser's history, the same for the three tabs:
// - entering the page is one step (`page`; `link` when it was opened by its
//   address, with no screen of the app known under it);
// - where the list and the request are two steps, opening a row is one more
//   (`request`), always over its list;
// - a tab, a filter, and the row beside a wide list replace the step they are on;
// - whatever closes the request (Back, List, Escape, an answer, another tab)
//   goes back over its step, and lands on the list as it reads then.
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
interface PageStep { inboxPage: "page" | "link" | "request" }
const stepOf = (history: PageHistory): PageStep["inboxPage"] | undefined => (history.state as Partial<PageStep> | null)?.inboxPage;

// history.back() lands later: until then the page writes nothing and goes back no further.
let leaving = 0;
const LANDS_MS = 1_000;
export const inboxStepPending = (): boolean => Date.now() - leaving < LANDS_MS;
function goBack(history: PageHistory): void {
  leaving = Date.now();
  history.back();
}

/** Where the page stands: its list, and the open request. `stacked`: the
 * request stands in the list's place, a step of its own. */
export interface InboxPlace { list: string; request: string | null; stacked: boolean }

/** Writes where the page stands, adding or going back over the request's step. */
export function writeInboxAddress(place: InboxPlace, loc: PageLocation = location, history: PageHistory = window.history): void {
  if (inboxStepPending()) return;
  const url = (hash: string) => `${loc.pathname}${loc.search}${hash}`;
  const replace = (hash: string, step: PageStep["inboxPage"]) => {
    if (loc.hash !== hash || stepOf(history) !== step) history.replaceState({ inboxPage: step }, "", url(hash));
  };
  const hash = place.request ?? place.list;
  try {
    if (!parseInboxPageHash(loc.hash)) history.pushState({ inboxPage: "page" }, "", url(place.stacked ? place.list : hash));
    const step = stepOf(history) ?? "link";
    if (!place.stacked) {
      if (step === "request") goBack(history);
      else replace(hash, step);
    } else if (step === "request") {
      replace(hash, step);
    } else {
      replace(place.list, step);
      history.pushState({ inboxPage: "request" }, "", url(hash));
    }
  } catch { /* a browser that limits history writes: the page still works */ }
}

/** The browser moved. Back on the page's own step from a request, that step
 * takes `hash`, the page as it reads now: the list of the tab the request was
 * opened from, or the wide page. True when it did. */
export function landInboxAddress(fromRequest: boolean, hash: string, loc: PageLocation = location, history: PageHistory = window.history): boolean {
  leaving = 0;
  const step = stepOf(history);
  if (!fromRequest || !parseInboxPageHash(loc.hash) || (step !== "page" && step !== "link")) return false;
  try { history.replaceState({ inboxPage: step }, "", `${loc.pathname}${loc.search}${hash}`); } catch { /* ignore */ }
  return true;
}

export const onInboxRequestStep = (history: PageHistory = window.history): boolean => stepOf(history) === "request";

/** Goes back to the screen the page was opened over; false when the browser
 * does not know it (a link): the caller moves by itself. */
export function leaveInboxStep(history: PageHistory = window.history): boolean {
  if (stepOf(history) !== "page") return false;
  goBack(history);
  return true;
}

/** The page left the screen by another way (a bot, a menu): its address goes with it. */
export function clearInboxAddress(loc: PageLocation = location, history: PageHistory = window.history): void {
  leaving = 0;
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
