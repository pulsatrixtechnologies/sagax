// The addresses that open a screen of the app (`#approvals`, `#approvals?…`,
// `#code`, `#code/<run>`, `#achievements`, `#achievements/<category>`,
// `#new-bot`, `#edit-bot/<id>`, and while My profile is on `#profile` and
// `#profile/<view>`), read at load and on every hash change of an open tab.
// Any other hash (`#inbox`, a pairing `#code=…`) is left to its owner.
// With My profile on, `#achievements…` opens that view inside the profile and
// `#achievements/settings` opens Edit profile: the store names the view the
// Achievements action opened (src/state/store/reduce-profile.ts).
import { isInboxHash } from "../../shared/approvals-inbox";
import { ACHIEVEMENT_CATEGORIES } from "../../shared/achievements";
import { codeHashTarget } from "@/lib/code-runs";
import { profileHashTarget, type ProfileViewName } from "@/lib/profile-views";
import type { AchievementsCategory } from "@/state/store";

export type ViewHashAction =
  | { type: "showApprovals" }
  | { type: "showCode"; runId?: string }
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

/** `#profile` or `#profile/<view>` opens My profile on that view, then
 * clears; true when the hash named one. Only while the switch is on: off,
 * the address is left alone, as any hash the app does not know. */
export function followProfileHash(
  dispatch: (action: ViewHashAction) => void,
  loc: Pick<Location, "hash" | "pathname" | "search"> = location,
  historyApi: Pick<History, "replaceState" | "state"> | null = globalThis.history ?? null,
): boolean {
  const target = profileHashTarget(loc.hash);
  if (!target) return false;
  dispatch({ type: "showProfile", view: target.view });
  try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
  return true;
}

/** Opens the screen the hash names; true when it named one. The Approvals
 * screen keeps its filters in the address; `#code`, `#achievements`,
 * `#new-bot`, `#edit-bot/…` and `#profile…` clear after open so following
 * them again works. `profilePage`: My profile's switch is on. */
export function followViewHash(
  dispatch: (action: ViewHashAction) => void,
  loc: Pick<Location, "hash" | "pathname" | "search"> = location,
  historyApi: Pick<History, "replaceState" | "state"> | null = globalThis.history ?? null,
  profilePage = false,
): boolean {
  if (profilePage && followProfileHash(dispatch, loc, historyApi)) return true;
  if (isInboxHash(loc.hash)) {
    dispatch({ type: "showApprovals" });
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

/** Drops a `#approvals…` or `#code…` hash once its screen is no longer
 * shown, so following the same address again fires a hash change and opens
 * it. True when it cleared one. */
export function clearLeftViewHash(
  activeView: string,
  loc: Pick<Location, "hash" | "pathname" | "search"> = location,
  historyApi: Pick<History, "replaceState" | "state"> | null = globalThis.history ?? null,
): boolean {
  const left = (isInboxHash(loc.hash) && activeView !== "approvals") || (codeHashTarget(loc.hash) !== null && activeView !== "code");
  if (!left) return false;
  try { historyApi?.replaceState(historyApi.state, "", `${loc.pathname}${loc.search}`); } catch { /* ignore */ }
  return true;
}

/** Follows the hash now and on every later change; returns the cleanup.
 * `profilePage` reads My profile's switch at each change. */
export function watchViewHash(dispatch: (action: ViewHashAction) => void, profilePage: () => boolean = () => false): () => void {
  followViewHash(dispatch, location, globalThis.history ?? null, profilePage());
  const onHashChange = () => { followViewHash(dispatch, location, globalThis.history ?? null, profilePage()); };
  window.addEventListener("hashchange", onHashChange);
  return () => window.removeEventListener("hashchange", onHashChange);
}
