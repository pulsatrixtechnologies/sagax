// Which tiles the showcase draws (My profile v2, lot 6 [M-20261207-056]).
// Pure: the component only names them. A stored id that no longer qualifies
// stays stored; the tile drops, and a return shows it again.
import { achievementById } from "../../../../shared/achievements-catalog";
import { PROFILE_SHOWCASE_MAX, type ProfileShowcase } from "../../../../shared/profile-card";

/** A bot the showcase may feature: the person's own, still in their list. */
export interface ShowcaseBot {
  id: string;
  name: string;
  title: string;
  hidden?: boolean;
}

/** A page the showcase may feature. `pages` null means the list is not loaded yet. */
export interface ShowcasePage {
  id: string;
  title: string;
  status: string;
  expired?: boolean;
  expiresAt?: number | null;
}

export type ShowcaseTile =
  | { kind: "achievement"; id: string }
  | { kind: "streak"; days: number }
  | { kind: "bot"; id: string; name: string; title: string }
  | { kind: "app"; id: string; title: string };

/** A published app that has not expired, the same rule the server uses for a featured app. */
export function pageIsShown(page: ShowcasePage, now: number): boolean {
  if (page.status !== "published" || page.expired === true) return false;
  if (typeof page.expiresAt === "number" && page.expiresAt <= now) return false;
  return true;
}

/** The person's visible bots. A hidden bot is not on My team, so it is not featured. */
export function botsShown(bots: readonly ShowcaseBot[]): ShowcaseBot[] {
  return bots.filter((bot) => bot.id && !bot.hidden);
}

/** Pages the editor may offer. A list that has not loaded yet offers none. */
export function pagesShown(pages: readonly ShowcasePage[] | null, now: number): ShowcasePage[] {
  if (!pages) return [];
  return pages.filter((page) => pageIsShown(page, now));
}

/** Read `GET /api/pages`. Anything that is not a list is an empty list, so a
 * failed or older answer drops the app tile instead of showing a stale one. */
export function readShowcasePages(body: unknown): ShowcasePage[] {
  const list = body && typeof body === "object" && "pages" in body ? (body as { pages?: unknown }).pages : null;
  if (!Array.isArray(list)) return [];
  const pages: ShowcasePage[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const page = entry as Partial<ShowcasePage>;
    if (typeof page.id !== "string" || typeof page.title !== "string" || !page.title.trim()) continue;
    pages.push({
      id: page.id,
      title: page.title,
      status: typeof page.status === "string" ? page.status : "",
      ...(page.expired === true ? { expired: true } : {}),
      ...(typeof page.expiresAt === "number" || page.expiresAt === null ? { expiresAt: page.expiresAt } : {}),
    });
  }
  return pages;
}

/** Tiles in the mock-up's order: pinned achievements, the streak while one runs, the bot, the app. */
export function showcaseTiles(input: {
  showcase?: ProfileShowcase | null;
  streak: number;
  unlocked: ReadonlySet<string>;
  bots: readonly ShowcaseBot[];
  pages: readonly ShowcasePage[] | null;
  now: number;
}): ShowcaseTile[] {
  const showcase = input.showcase ?? {};
  const tiles: ShowcaseTile[] = [];
  const seen = new Set<string>();
  for (const id of showcase.achievements ?? []) {
    if (seen.has(id) || !input.unlocked.has(id) || !achievementById(id)) continue;
    seen.add(id);
    tiles.push({ kind: "achievement", id });
    if (tiles.length >= PROFILE_SHOWCASE_MAX) break;
  }
  if (input.streak > 0) tiles.push({ kind: "streak", days: input.streak });
  const bot = botsShown(input.bots).find((entry) => entry.id === showcase.botId);
  if (bot) tiles.push({ kind: "bot", id: bot.id, name: bot.name, title: bot.title });
  if (input.pages && showcase.pageId) {
    const page = input.pages.find((entry) => entry.id === showcase.pageId);
    if (page && pageIsShown(page, input.now)) tiles.push({ kind: "app", id: page.id, title: page.title });
  }
  return tiles;
}

/** Pin or unpin one achievement. The list is replaced whole. Empty clears the
 * field and keeps the bot and the app. A seventh pin is refused. */
export function nextPinnedAchievements(current: readonly string[] | undefined, id: string): { achievements: string[] | null } | { full: true } {
  const list = [...new Set(current ?? [])];
  if (list.includes(id)) {
    const next = list.filter((entry) => entry !== id);
    return { achievements: next.length ? next : null };
  }
  if (list.length >= PROFILE_SHOWCASE_MAX) return { full: true };
  return { achievements: [...list, id] };
}
