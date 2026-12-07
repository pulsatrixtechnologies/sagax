// A person's card on My profile (my profile v2, lot 2): their banner, edited
// like a bot's (M-20261207-034); their showcase at the top of General, with
// featured achievements, a featured bot and a featured app (D-20261207-031,
// D-20261207-032); their avatar's animated file, its switch and a mascot look
// (D-20261207-033). It is kept with the person's achievements
// (server/achievements/achievements.ts) and rides the routes that already
// serve them:
//
//   GET /api/me/achievements           `card`, whole, for its person
//   PUT /api/me/achievements/settings  { card: ProfileCardPatch }, beside { settings } or alone
//   GET /api/achievements/public       `card`, its public part, while the card is public
//
// Every field is optional and a field at its default is absent. A client that
// never sends `card` (an older app, the released iPhone app) leaves it as it
// is. No tier is stored here: it stays computed from an achievement's points
// (D-20261207-046). No written title either: a title is one that was earned
// (D-20261207-048).
import { z } from "zod";

import { botAvatarUrlSchema } from "./bot-avatar.ts";
import {
  BANNER_FOCUS_CENTER,
  BANNER_ZOOM_MIN,
  bannerEffectsActive,
  botBannerPatchShape,
  clampBannerFocus,
  clampBannerZoom,
  normalizeBannerEffects,
  type BotBannerEffects,
  type BotBannerPreset,
} from "./bot-banner.ts";
import { botMascotLook, mascotLookSchema, type MascotLook } from "./mascot-look.ts";

/** Featured achievements a showcase holds at most. */
export const PROFILE_SHOWCASE_MAX = 6;

/** The banner: the bot's banner fields (shared/bot-banner.ts), drawn with
 * `botBannerProfile`. A field at its default is absent. */
export interface ProfileBanner {
  bannerUrl?: string;
  bannerPreset?: Exclude<BotBannerPreset, "default">;
  bannerZoom?: number;
  bannerFocusX?: number;
  bannerFocusY?: number;
  bannerEffects?: BotBannerEffects;
}

/** The showcase: achievement ids (unlocked ones, in the person's order), one
 * of the person's bots, one of their published apps (a page id). */
export interface ProfileShowcase {
  achievements?: string[];
  botId?: string;
  pageId?: string;
}

/** The avatar beside the still photo (`PUT /api/me/avatar`, unchanged): the
 * animated file, the person's switch (absent: on; false: still everywhere)
 * and the mascot look the photo was drawn from. */
export interface ProfileAvatar {
  animatedUrl?: string;
  animate?: false;
  mascotLook?: MascotLook;
}

export interface ProfileCard {
  banner?: ProfileBanner;
  showcase?: ProfileShowcase;
  avatar?: ProfileAvatar;
}

/** What a colleague receives (D-20261207-003, D-20261207-032,
 * M-20261207-034): the banner, the showcase narrowed to what this colleague
 * may already see, and the animated file while the person's switch is on. */
export interface PublicProfileCard {
  banner?: ProfileBanner;
  showcase?: ProfileShowcase;
  avatar?: { animatedUrl: string };
}

const ACHIEVEMENT_ID = /^[a-z0-9-]{1,40}$/;
const BOT_ID = /^[\w-]{1,80}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** An animated avatar: a stored GIF, WebP or PNG (APNG) attachment. */
export const animatedAvatarUrlSchema = botAvatarUrlSchema.refine((url) => !url.endsWith(".jpg"), "must be a stored GIF, WebP or PNG attachment");

const bannerPatchSchema = z.object(botBannerPatchShape).strict();
const showcasePatchSchema = z
  .object({
    achievements: z
      .union([z.array(z.string().regex(ACHIEVEMENT_ID)).max(PROFILE_SHOWCASE_MAX), z.null()], {
        error: `achievements must be a list of at most ${PROFILE_SHOWCASE_MAX} achievement ids, or null`,
      })
      .optional(),
    botId: z.union([z.string().regex(BOT_ID), z.literal(""), z.null()], { error: "botId must be a bot id, or null" }).optional(),
    pageId: z.union([z.string().regex(PAGE_ID), z.literal(""), z.null()], { error: "pageId must be a published app's id, or null" }).optional(),
  })
  .strict();
const avatarPatchSchema = z
  .object({
    animatedUrl: z
      .union([animatedAvatarUrlSchema, z.literal(""), z.null()], { error: "animatedUrl must be a stored GIF, WebP or PNG attachment, or null" })
      .optional(),
    animate: z.union([z.boolean(), z.null()], { error: "animate must be true, false or null" }).optional(),
    mascotLook: z.union([mascotLookSchema, z.null()], { error: "mascotLook must be a mascot look ({ character, skins, ... }), or null" }).optional(),
  })
  .strict();

const PART_SCHEMAS = { banner: bannerPatchSchema, showcase: showcasePatchSchema, avatar: avatarPatchSchema } as const;
type PartName = keyof typeof PART_SCHEMAS;
const PARTS = Object.keys(PART_SCHEMAS) as PartName[];

/** A change of the card: each part sent changes the fields it names (null or
 * "" clears one, as on a bot's profile); a part sent as null clears it; a
 * part left out stays. */
export interface ProfileCardPatch {
  banner?: z.infer<typeof bannerPatchSchema> | null;
  showcase?: z.infer<typeof showcasePatchSchema> | null;
  avatar?: z.infer<typeof avatarPatchSchema> | null;
}

/** The patch a PUT carries, or what is wrong with it (shape only; what the
 * card may name is checked by the server). */
export function parseProfileCardPatch(input: unknown): { ok: true; patch: ProfileCardPatch } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "card must be an object" };
  const value = input as Record<string, unknown>;
  const unknown = Object.keys(value).filter((key) => !(PARTS as string[]).includes(key));
  if (unknown.length) return { ok: false, error: `card takes banner, showcase and avatar, not ${unknown.join(", ")}` };
  const patch: ProfileCardPatch = {};
  for (const part of PARTS) {
    if (value[part] === undefined) continue;
    if (value[part] === null) {
      patch[part] = null;
      continue;
    }
    const parsed = PART_SCHEMAS[part].safeParse(value[part]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = [part, ...(issue?.path ?? []).filter((step) => typeof step !== "number")].join(".");
      return { ok: false, error: `card.${where}: ${issue?.message ?? "invalid"}` };
    }
    (patch as Record<PartName, unknown>)[part] = parsed.data;
  }
  return { ok: true, patch };
}

const isEmpty = (value: object | undefined): boolean => !value || Object.keys(value).length === 0;

function mergeBanner(base: ProfileBanner, patch: NonNullable<ProfileCardPatch["banner"]>): ProfileBanner | undefined {
  const out: ProfileBanner = { ...base };
  if (patch.bannerUrl !== undefined) {
    if (patch.bannerUrl) out.bannerUrl = patch.bannerUrl;
    else delete out.bannerUrl;
  }
  if (patch.bannerPreset !== undefined) {
    if (patch.bannerPreset && patch.bannerPreset !== "default") out.bannerPreset = patch.bannerPreset;
    else delete out.bannerPreset;
  }
  if (patch.bannerZoom !== undefined) {
    const zoom = clampBannerZoom(patch.bannerZoom);
    if (zoom !== BANNER_ZOOM_MIN) out.bannerZoom = zoom;
    else delete out.bannerZoom;
  }
  for (const key of ["bannerFocusX", "bannerFocusY"] as const) {
    if (patch[key] === undefined) continue;
    const focus = clampBannerFocus(patch[key]);
    if (focus !== BANNER_FOCUS_CENTER) out[key] = focus;
    else delete out[key];
  }
  if (patch.bannerEffects !== undefined) {
    const effects = patch.bannerEffects ? normalizeBannerEffects(patch.bannerEffects) : {};
    if (bannerEffectsActive(effects)) out.bannerEffects = effects;
    else delete out.bannerEffects;
  }
  return isEmpty(out) ? undefined : out;
}

function mergeShowcase(base: ProfileShowcase, patch: NonNullable<ProfileCardPatch["showcase"]>): ProfileShowcase | undefined {
  const out: ProfileShowcase = { ...base };
  if (patch.achievements !== undefined) {
    const ids = [...new Set(patch.achievements ?? [])].slice(0, PROFILE_SHOWCASE_MAX);
    if (ids.length) out.achievements = ids;
    else delete out.achievements;
  }
  for (const key of ["botId", "pageId"] as const) {
    if (patch[key] === undefined) continue;
    if (patch[key]) out[key] = patch[key];
    else delete out[key];
  }
  return isEmpty(out) ? undefined : out;
}

function mergeAvatar(base: ProfileAvatar, patch: NonNullable<ProfileCardPatch["avatar"]>): ProfileAvatar | undefined {
  const out: ProfileAvatar = { ...base };
  if (patch.animatedUrl !== undefined) {
    if (patch.animatedUrl) out.animatedUrl = patch.animatedUrl;
    else delete out.animatedUrl;
  }
  if (patch.animate !== undefined) {
    if (patch.animate === false) out.animate = false;
    else delete out.animate;
  }
  if (patch.mascotLook !== undefined) {
    if (patch.mascotLook) out.mascotLook = patch.mascotLook;
    else delete out.mascotLook;
  }
  return isEmpty(out) ? undefined : out;
}

/** The card with a patch applied. Pure; a part left empty is dropped. */
export function mergeProfileCard(card: ProfileCard, patch: ProfileCardPatch): ProfileCard {
  const next: ProfileCard = { ...card };
  const set = <K extends PartName>(key: K, value: ProfileCard[K] | undefined) => {
    if (value === undefined) delete next[key];
    else next[key] = value;
  };
  if (patch.banner !== undefined) set("banner", patch.banner === null ? undefined : mergeBanner(card.banner ?? {}, patch.banner));
  if (patch.showcase !== undefined) set("showcase", patch.showcase === null ? undefined : mergeShowcase(card.showcase ?? {}, patch.showcase));
  if (patch.avatar !== undefined) set("avatar", patch.avatar === null ? undefined : mergeAvatar(card.avatar ?? {}, patch.avatar));
  return next;
}

/** Each field of a stored part that still reads, the others dropped. */
function storedPart<K extends PartName>(part: K, value: unknown): NonNullable<ProfileCardPatch[K]> {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out as NonNullable<ProfileCardPatch[K]>;
  const shape = PART_SCHEMAS[part].shape as Record<string, z.ZodType>;
  for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
    if (!shape[key]) continue;
    // a look a newer build wrote keeps what this build draws (botMascotLook)
    if (key === "mascotLook" && field && typeof field === "object") {
      out[key] = botMascotLook(field);
      continue;
    }
    const read = shape[key]!.safeParse(key === "achievements" && Array.isArray(field) ? field.slice(0, PROFILE_SHOWCASE_MAX) : field);
    if (read.success) out[key] = read.data;
  }
  return out as NonNullable<ProfileCardPatch[K]>;
}

/** A card read back from the stored file: what is malformed drops, field by field. */
export function cleanProfileCard(value: unknown): ProfileCard {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const stored = value as Record<string, unknown>;
  return mergeProfileCard({}, {
    ...(stored.banner ? { banner: storedPart("banner", stored.banner) } : {}),
    ...(stored.showcase ? { showcase: storedPart("showcase", stored.showcase) } : {}),
    ...(stored.avatar ? { avatar: storedPart("avatar", stored.avatar) } : {}),
  });
}

export function isEmptyProfileCard(card: ProfileCard | undefined): boolean {
  return !card || (!card.banner && !card.showcase && !card.avatar);
}

/** The stored images a card names (its banner, its animated avatar). With
 * `shown`, only those a colleague is shown: the animated file is shown while
 * the person's switch is on. */
export function profileCardImages(card: ProfileCard | undefined, shown = false): string[] {
  const out: string[] = [];
  if (card?.banner?.bannerUrl) out.push(card.banner.bannerUrl);
  if (card?.avatar?.animatedUrl && !(shown && card.avatar.animate === false)) out.push(card.avatar.animatedUrl);
  return out;
}
