// The addresses that open a screen of the app (`#code`, `#code/<run>`, `#achievements`, `#achievements/<category>`,
// `#new-bot`, `#edit-bot/<id>`, `#profile` and `#profile/<view>`), read at
// load and on every hash change of an open tab, and the Inbox's own:
// `#approvals` and `#approvals?tab=…&scope=…&bot=…&kind=…&risky=1&q=…` open
// the Inbox tray at the bell on that tab with those filters [D-20261212-052],
// and `#inbox` (with its legacy `#todo`) opens it on Waiting. Any other hash
// (a pairing `#code=…`) is left to its owner. `#inbox/page` is the Inbox as a
// full page (src/lib/inbox-page.ts, #11389): the one address that stays while
// its page is shown, so a reload and the browser's Back find it. `#achievements…` opens that view
// inside My profile and `#achievements/settings` opens Edit profile: the
// store names the view the Achievements action opened
// (src/state/store/reduce-profile.ts).
import { isInboxHash, parseInboxHash, type InboxFilters } from "../../shared/approvals-inbox";
import { ACHIEVEMENT_CATEGORIES } from "../../shared/achievements";
import { codeHashTarget } from "@/lib/code-runs";
import { parseInboxHash as parseInboxLink } from "@/lib/inbox-deep-link";
import { parseInboxPageHash } from "@/lib/inbox-page";
import { openInboxTray } from "@/lib/inbox-tray";
import { profileHashTarget, type ProfileViewName } from "@/lib/profile-views";
import type { AchievementsCategory } from "@/state/store";

export type ViewHashAction =
  | { type: "showCode"; runId?: string }
  | { type: "showInbox"; filters?: InboxFilters; key?: string }
  | { type: "showAchievements"; category?: AchievementsCategory }
  | { type: "showProfile"; view: ProfileViewName }
  | { type: "openBotWizard" }
  | { type: "openPersonaEditor"; botId: string };

const ACHIEVEMENTS_CATEGORIES: readonly string[] = ["all", ...ACHIEVEMENT_CATEGORIES, "settings"];

/** `#achievements` opens the page on All, `#achievements/<category>` on that
 * category (an unknown one falls back to All). Null for any other hash. */
export function achievementsHashTarget(hash: string): { category?: AchievementsCategory } | null {
  const match = /^#achievements(?:\/([a-z-]+))?\/?$/.exec(hash);
  if (!match) return null;
  const named = match[1];
  return named && ACHIEVEMENTS_CATEGORIES.includes(named) ? { category: named as AchievementsCategory } : {};
}

/** `#new-bot` opens the creation view. Null for any other hash. */
export function newBotHashTarget(hash: string): true | null {
  return /^#new-bot\/?$/.test(hash) ? true : null;
}

/** `#edit-bot/<id>` opens Edit bot for that bot. Null when the hash is not
 * that form (an empty id is rejected). */
export function editBotHashTarget(hash: string): { botId: string } | null {
  const match = /^#edit-bot\/([^/?#]+)\/?$/.exec(hash);
  if (!match?.[1]) return null;
  try {
    return { botId: decodeURIComponent(match[1]) };
  } catch {
    return { botId: match[1] };
  }
}

/** Opens the screen the hash names; true when it named one. Every hash but
 * the Inbox page's clears after open, so following the same address again works. */
export function followViewHash(
  dispatch: (action: ViewHashAction) => void,
  loc: Pick<Location, "hash" | "pathname" | "search"> = location,
  historyApi: Pick<History, "replaceState" | "state"> | null = globalThis.history ?? null,
): boolean {
  const profile = profileHashTarget(loc.hash);
  if (profile) {
    dispatch({ type: "showProfile", view: profile.view });
    try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
    return true;
  }
  const inboxPage = parseInboxPageHash(loc.hash);
  if (inboxPage) {
    dispatch({ type: "showInbox", ...inboxPage });
    return true;
  }
  // The Inbox is a tray over whatever is on screen: no view changes.
  if (isInboxHash(loc.hash) || parseInboxLink(loc.hash)) {
    openInboxTray(isInboxHash(loc.hash) ? { filters: parseInboxHash(loc.hash) } : {});
    try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
    return true;
  }
  const achievements = achievementsHashTarget(loc.hash);
  if (achievements) {
    dispatch({ type: "showAchievements", ...achievements });
    try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
    return true;
  }
  if (newBotHashTarget(loc.hash)) {
    dispatch({ type: "openBotWizard" });
    try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
    return true;
  }
  const editBot = editBotHashTarget(loc.hash);
  if (editBot) {
    dispatch({ type: "openPersonaEditor", botId: editBot.botId });
    try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
    return true;
  }
  const target = codeHashTarget(loc.hash);
  if (!target) return false;
  dispatch({ type: "showCode", ...target });
  try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
  return true;
}

/** Drops a `#code…` hash once its screen is no longer shown, so following
 * the same address again fires a hash change and opens it. True when it
 * cleared one. */
export function clearLeftViewHash(
  activeView: string,
  loc: Pick<Location, "hash" | "pathname" | "search"> = location,
  historyApi: Pick<History, "replaceState" | "state"> | null = globalThis.history ?? null,
): boolean {
  const left = codeHashTarget(loc.hash) !== null && activeView !== "code";
  if (!left) return false;
  try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
  return true;
}

/** Follows the hash now and on every later change; returns the cleanup. */
export function watchViewHash(dispatch: (action: ViewHashAction) => void): () => void {
  followViewHash(dispatch, location, globalThis.history ?? null);
  const onHashChange = () => { followViewHash(dispatch, location, globalThis.history ?? null); };
  window.addEventListener("hashchange", onHashChange);
  return () => window.removeEventListener("hashchange", onHashChange);
}
