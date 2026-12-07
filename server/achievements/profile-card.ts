// What a person's card (shared/profile-card.ts) may name, and what a
// colleague receives of it. The store (achievements.ts) keeps the card; the
// route (server/routes/achievements.ts) runs these checks before it writes
// and narrows the public card per viewer.
//
// Isolation between people (the standing guard): a card names only the
// person's own unlocked achievements, their own bot, their own published
// app and images they already read; a colleague receives a featured bot or
// app only when they may already see it (D-20261207-003, D-20261207-032).
import { lockedLookChange, type LookRefusal } from "./achievements-mastery.ts";
import type { AchievementDefinition } from "../../shared/achievements.ts";
import type { ProfileCard, ProfileCardPatch, PublicProfileCard } from "../../shared/profile-card.ts";
import { readableImageRefusal, type ImageReach } from "../attachments/readable-image.ts";

/** What the server knows of the things a card names
 * (server/index-leaves/profileCardAccess.ts binds it). */
export interface ProfileCardAccess {
  /** The bot exists and is this person's own. */
  ownsBot(person: string, botId: string): boolean;
  /** The bot is still `owner`'s, and `viewer` may already see it. */
  seesBot(viewer: string, owner: string, botId: string): boolean;
  /** A published app (a page) of this person. */
  ownsPage(person: string, pageId: string): boolean;
  /** Still `owner`'s and published, and `viewer` may already read it. */
  seesPage(viewer: string, owner: string, pageId: string): boolean;
  images: ImageReach;
}

export interface CardRefusal {
  status: 400 | 403;
  body: { error: string; code: string } | LookRefusal;
}

const refuse = (code: string, error: string): CardRefusal => ({ status: 400, body: { error, code } });

/** What the server must look up before a patch is written: the images, the
 * bot and the app it names. Without `access` (a server that wires none),
 * nothing of that is written. */
export function cardAccessRefusal(person: string, patch: ProfileCardPatch, access: ProfileCardAccess | undefined): CardRefusal | null {
  const images: Array<[string, string | null | undefined]> = [["banner.bannerUrl", patch.banner?.bannerUrl], ["avatar.animatedUrl", patch.avatar?.animatedUrl]];
  for (const [field, url] of images) {
    if (!url) continue;
    const refusal = access ? readableImageRefusal(url, person, access.images) : "this server cannot check card images";
    if (refusal) return refuse("card_image", `card.${field} ${refusal}`);
  }
  const botId = patch.showcase?.botId;
  if (botId && !access?.ownsBot(person, botId)) return refuse("card_bot", "card.showcase.botId must be one of your own bots");
  const pageId = patch.showcase?.pageId;
  if (pageId && !access?.ownsPage(person, pageId)) return refuse("card_page", "card.showcase.pageId must be one of your own published apps");
  return null;
}

/** What the person's own record decides: a featured achievement is one they
 * unlocked, and a mascot look passes the same lock as a bot's (403
 * look_locked, lockedLookChange). */
export function cardRecordRefusal(
  patch: ProfileCardPatch,
  record: { unlocked: Readonly<Record<string, number>>; card?: ProfileCard },
  rewards: ReadonlySet<string>,
  catalog: readonly AchievementDefinition[],
): CardRefusal | null {
  for (const id of patch.showcase?.achievements ?? []) {
    if (!catalog.some((item) => item.id === id)) return refuse("card_achievement", `card.showcase.achievements: no achievement is called "${id}"`);
    if (!record.unlocked[id]) return refuse("card_achievement", `card.showcase.achievements: "${id}" is not unlocked; only an unlocked achievement goes in the showcase`);
  }
  const look = patch.avatar?.mascotLook;
  const locked = look ? lockedLookChange(record.card?.avatar?.mascotLook, look, rewards) : null;
  return locked ? { status: 403, body: locked } : null;
}

/**
 * What `viewer` receives of `owner`'s card, the card being public: the
 * banner (its image while this viewer reads it), the showcase's unlocked
 * achievements, its bot and its app only when this viewer may already see
 * them, and the animated avatar while the person's switch is on. The mascot
 * look stays the person's: everyone else sees the still photo drawn from it.
 * Undefined when nothing is left.
 */
export function publicProfileCard(owner: string, card: ProfileCard, unlocked: (id: string) => boolean, viewer: string, access: ProfileCardAccess): PublicProfileCard | undefined {
  const out: PublicProfileCard = {};
  if (card.banner) {
    const { bannerUrl, ...rest } = card.banner;
    const banner = { ...rest, ...(bannerUrl && access.images.reads(viewer, bannerUrl) ? { bannerUrl } : {}) };
    if (Object.keys(banner).length) out.banner = banner;
  }
  const showcase = card.showcase;
  if (showcase) {
    const achievements = (showcase.achievements ?? []).filter(unlocked);
    const shown = {
      ...(achievements.length ? { achievements } : {}),
      ...(showcase.botId && access.seesBot(viewer, owner, showcase.botId) ? { botId: showcase.botId } : {}),
      ...(showcase.pageId && access.seesPage(viewer, owner, showcase.pageId) ? { pageId: showcase.pageId } : {}),
    };
    if (Object.keys(shown).length) out.showcase = shown;
  }
  const animatedUrl = card.avatar?.animate === false ? undefined : card.avatar?.animatedUrl;
  if (animatedUrl && access.images.reads(viewer, animatedUrl)) out.avatar = { animatedUrl };
  return Object.keys(out).length ? out : undefined;
}
