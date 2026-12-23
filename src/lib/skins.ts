// Skins are pure CSS. Every one of them is a block of custom properties in
// styles.css, selected by a `data-skin` attribute; this module only decides
// which one is active and remembers the choice. Nothing here knows a colour —
// that keeps the two halves from drifting apart, and it means adding a skin is
// one CSS block plus one line in SKINS.

import { autoPairs, followsSystem, isSkinDepth, isSkinTexture, isStoredTint, isUnchosenDefault, LEGACY_SKINS, normalizeWorn, PHONE_SKINS, readRememberedVariants, readSkinAuto, readSkinMode, writeSkinAuto, type SkinDepth, type SkinTexture } from "./skin-families";
import { customKindOf } from "./custom-tint";
import { SKIN_IDS, type SkinId } from "./skin-ids";

export { SKIN_IDS, type SkinId };

export type Skin = {
  id: SkinId;
  name: string;
  /** One line, shown under the name in the picker. */
  tagline: string;
  /** A secret skin: the picker lists it only once this device has unlocked it. */
  secret?: boolean;
};

export const SKINS: readonly Skin[] = [
  { id: "sagax-dark", name: "Sagax", tagline: "Warm charcoal lit in amber, the colours of the Pulsatrix website." },
  { id: "sagax-light", name: "Sagax Light", tagline: "Linen and ochre, the colours of the Pulsatrix website by day." },
  { id: "pulsatrix", name: "Pulsatrix Blue", tagline: "Pulsatrix blue on a neutral dark ground." },
  { id: "pulsatrix-light", name: "Pulsatrix Blue Light", tagline: "Pulsatrix blue on a bright ice ground, with the same soft glow from the top." },
  { id: "midnight", name: "Midnight", tagline: "The original. Cool and dark." },
  { id: "atelier", name: "Atelier", tagline: "Daylight on paper, warm and quiet." },
  { id: "foundry", name: "Foundry", tagline: "Night shift. Dark, warm, lit in brass." },
  { id: "lagoon", name: "Lagoon", tagline: "Cool daylight. Porcelain and deep teal." },
  { id: "graphite", name: "Graphite", tagline: "Quiet charcoal and softened steel blue." },
  { id: "linen", name: "Linen", tagline: "Clean daylight with a restrained navy accent." },
  { id: "dusk", name: "Dusk", tagline: "Muted plum after dark, calm and low-key." },
  { id: "daylight", name: "Daylight", tagline: "Midnight in reverse. Near-white, ink-black bubbles." },
  { id: "retro98", name: "Hibou 98", tagline: "Bevelled grey windows on a teal desktop, straight out of the late 90s.", secret: true },
  { id: "meadow", name: "Meadow", tagline: "Fresh white with a calm green." },
  { id: "claude-light", name: "Claude", tagline: "Inspired by Claude: the Mac app's neutral greys, replies in a sans." },
  { id: "claude-dark", name: "Claude", tagline: "Inspired by Claude: the Mac app's neutral greys, replies in a sans." },
  { id: "reference-light", name: "Grok Bot", tagline: "Inspired by Grok Bot: the Sand greys, the system font, monochrome buttons, a blue for the unread and the links." },
  { id: "reference-dark", name: "Grok Bot", tagline: "Inspired by Grok Bot: the Sand greys, the system font, monochrome buttons, a blue for the unread and the links." },
  { id: "dots-light", name: "Dots", tagline: "Inspired by Dots: a white page, round grey bubbles, your bubble and Send in your bot's colour." },
  { id: "dots-dark", name: "Dots", tagline: "Inspired by Dots: a white page, round grey bubbles, your bubble and Send in your bot's colour." },
];

/** The skins the picker shows: every public one, plus the secret ones this device unlocked. */
export function visibleSkins(unlocked: boolean, active?: SkinId): readonly Skin[] {
  return SKINS.filter((skin) => !skin.secret || unlocked || skin.id === active);
}

/** The palette of the website; its light or dark skin follows the system until the person picks one (defaultSkin). */
export const DEFAULT_SKIN: SkinId = "sagax-dark";

export const SKIN_KEY = "omb-skin";
/** The colour (or Windows edition) laid over the worn skin; absent for the family's own look. */
export const SKIN_TINT_KEY = "omb-skin-tint";
/** How far a colour reaches: absent for the accent only, "full" for the whole surface. */
export const SKIN_DEPTH_KEY = "omb-skin-depth";
/** A texture over the ground: absent for none. */
export const SKIN_TEXTURE_KEY = "omb-skin-texture";

// The input is whatever localStorage handed back — a string this app wrote
// on an earlier run, a value edited by hand, or a leftover from a renamed
// skin. The list is the schema.
function isSkinId(value: unknown): value is SkinId {
  // SAFETY: the assertion only satisfies includes()' parameter type; the
  // check itself is what decides, and a non-member returns false.
  return SKIN_IDS.includes(value as SkinId);
}

// Reaching for localStorage is itself a failure point: on an origin with
// storage blocked the getter throws, and `typeof` alone doesn't shield it.
function getStore(): Storage | undefined {
  try {
    // A bare feature test, not a narrowing of parsed input: in a renderer
    // without storage the identifier is simply not defined.
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The system's scheme (Auto follows it); light when it cannot be read. */
export function prefersDarkScheme(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
}

/** The skin worn here for a stored one only the iPhone app draws, or undefined. */
function phoneSkinStandIn(stored: string | null | undefined): SkinId | undefined {
  return stored && Object.hasOwn(PHONE_SKINS, stored) ? PHONE_SKINS[stored] : undefined;
}

/** The stored skin as worn: under Auto (skin-families.ts), the stored
 * variant's light or dark skin for the system's scheme now. */
export function resolveStoredSkin(stored: string | null | undefined, auto: boolean, prefersDark: boolean): SkinId {
  const raw = isSkinId(stored) ? stored : phoneSkinStandIn(stored) ?? DEFAULT_SKIN;
  // a skin no variant lists any more is worn as its mapped base (its colour comes from readSkinTint)
  const skin = LEGACY_SKINS[raw]?.skin ?? raw;
  if (!auto) return skin;
  const pair = autoPairs()[skin];
  return pair ? pair[prefersDark ? 1 : 0] : skin;
}

/** The stored tint (a swatch's id, or a custom tint with its colours), or null; a legacy skin still stored brings its mapped colour. */
export function readSkinTint(): string | null {
  try {
    const store = getStore();
    const stored = store?.getItem(SKIN_KEY);
    const legacy = isSkinId(stored) ? LEGACY_SKINS[stored] : undefined;
    if (legacy) return legacy.tint;
    if (phoneSkinStandIn(stored)) return null;
    const tint = store?.getItem(SKIN_TINT_KEY);
    return isStoredTint(tint) ? tint : null;
  } catch {
    return null;
  }
}

export function readSkinDepth(): SkinDepth {
  try {
    const value = getStore()?.getItem(SKIN_DEPTH_KEY);
    return isSkinDepth(value) ? value : "accent";
  } catch {
    return "accent";
  }
}

export function readSkinTexture(): SkinTexture {
  try {
    const value = getStore()?.getItem(SKIN_TEXTURE_KEY);
    return isSkinTexture(value) ? value : "none";
  } catch {
    return "none";
  }
}

/** Stamp a stored choice on the document, and remember it (absent = the default). */
function stampChoice(attribute: "skinDepth" | "skinTexture", key: string, value: string, fallback: string): void {
  const root = document.documentElement;
  if (value === fallback) delete root.dataset[attribute];
  else root.dataset[attribute] = value;
  try {
    if (value === fallback) getStore()?.removeItem(key);
    else getStore()?.setItem(key, value);
  } catch {
    /* private mode: the choice lasts this session */
  }
}

/** How far a colour reaches: the accent only, or the whole surface (skin-depth.css). */
export function applySkinDepth(depth: SkinDepth): void {
  stampChoice("skinDepth", SKIN_DEPTH_KEY, depth, "accent");
}

/** A light texture over the ground (skin-texture.css). */
export function applySkinTexture(texture: SkinTexture): void {
  stampChoice("skinTexture", SKIN_TEXTURE_KEY, texture, "none");
}

/** A kept skin id, or null when it is only a default this app wrote by
 * itself: the person never chose it, so they wear today's default. */
export function chosenSkin(stored: string | null | undefined, tint?: string | null): string | null {
  const store = getStore();
  return isUnchosenDefault(stored, { auto: readSkinAuto(store), tint: tint ?? null, remembered: readRememberedVariants(store) }) ? null : (stored ?? null);
}

/** The skin of someone who never chose one: the default in the system's scheme, or in the mode a bot named. */
export function defaultSkin(): SkinId {
  const mode = readSkinMode(getStore());
  return resolveStoredSkin(DEFAULT_SKIN, true, mode === "light" || mode === "dark" ? mode === "dark" : prefersDarkScheme());
}

export function readSkin(): SkinId {
  try {
    const store = getStore();
    const kept = chosenSkin(store?.getItem(SKIN_KEY), store?.getItem(SKIN_TINT_KEY));
    return kept === null ? defaultSkin() : resolveStoredSkin(kept, readSkinAuto(store), prefersDarkScheme());
  } catch {
    return DEFAULT_SKIN;
  }
}

/** Remember a choice as it was made; applySkin alone never replaces a stored
 * phone-only skin with the one worn in its place. */
export function storeSkin(id: string): void {
  try {
    getStore()?.setItem(SKIN_KEY, id);
  } catch {
    /* quota or private mode: the skin still applies for this session */
  }
}

/**
 * Wear a skin chosen in the picker: the skin itself, and whether it follows
 * the system (Auto). A skin with no light and dark pair cannot follow it.
 */
export function chooseSkin(id: SkinId, auto: boolean, tint: string | null = null): void {
  writeSkinAuto(auto && Boolean(autoPairs()[id]), getStore());
  storeSkin(id);
  applySkin(id, tint);
}

/** Under Auto, or on a default nobody chose, the system switching between light and dark switches the
 * variant's skin, live. Installed once by main.tsx; returns the remover. */
export function installSkinAutoFollow(): () => void {
  let query: MediaQueryList | undefined;
  try {
    query = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-color-scheme: dark)");
  } catch {
    query = undefined;
  }
  if (!query) return () => undefined;
  const follow = () => {
    if (!followsSystem(getStore())) return;
    const worn = document.documentElement.dataset.skin;
    const next = resolveStoredSkin(worn, true, query?.matches === true);
    if (next !== worn) applySkin(next);
  };
  query.addEventListener?.("change", follow);
  return () => query?.removeEventListener?.("change", follow);
}

// Custom colours share a data attribute, so compare their full tint too.
let painted: { root: HTMLElement; id: SkinId; tint: string | null } | undefined;

/**
 * The browser's toolbar (the theme-color meta, index.html) follows the worn
 * page: the meta starts at the default skin's ground and is rewritten here
 * from the worn skin's own `--color-app` token, so a light preset never keeps
 * the default's dark toolbar (#8477). The sheet says the colour; this holds
 * none. An empty read (a sheet still loading) leaves the meta as it is.
 */
function syncThemeColor(): void {
  try {
    const meta = document.querySelector('meta[name="theme-color"]');
    const ground = getComputedStyle(document.documentElement).getPropertyValue("--color-app").trim();
    if (meta && ground) meta.setAttribute("content", ground);
  } catch {
    /* no document (a test double): the meta stays at its default */
  }
}

/**
 * Point the document at a skin and remember it. Called once before the first
 * paint (main.tsx) and again on every change from the picker — a stamped
 * attribute rather than a class so it can never collide with Tailwind.
 */
export function applySkin(requested: SkinId, requestedTint?: string | null): void {
  // `undefined` keeps the tint worn now when the skin's family has it (Auto
  // swapping light and dark, a gallery page re-applying the stored skin);
  // null clears it. A legacy skin is worn as its mapped base and colour.
  const keep = requestedTint === undefined ? readSkinTint() : requestedTint;
  const { skin: id, tint } = normalizeWorn(requested, keep);
  const root = document.documentElement;
  const kind = customKindOf(tint);
  if (painted?.root === root && painted.id === id && painted.tint === tint
    && root.dataset.skin === id && root.dataset.skinTint === (kind ?? tint ?? undefined)) {
    try {
      const store = getStore();
      if (store?.getItem(SKIN_KEY) === id && store.getItem(SKIN_TINT_KEY) === tint) return;
    } catch {
      // Retry persistence below when storage becomes available.
    }
  }
  // A structural skin brings a stylesheet layer that tokens cannot express.
  // It is fetched only when that skin is worn, and every rule in it is scoped
  // to the skin, so it stays inert after switching away. The colour tints are
  // small and always loaded; the Windows editions' chrome comes with Hibou 98.
  if (id === "retro98") {
    void import("../styles/retro98.css").catch(() => undefined);
    // every edition, not only the worn one: the picker's swatches read their colours
    void import("../styles/retro-editions.css").catch(() => undefined);
  }
  // A custom tint (M-20261119-073): its whole look comes from the person's
  // colours, in a sheet of its own (custom-colours.ts), stamped as its kind.
  if (kind) void import("./custom-colours").then((m) => { m.installCustomSheet(tint as string); syncThemeColor(); }).catch(() => undefined);
  painted = { root, id, tint };
  root.dataset.skin = id;
  if (tint) root.dataset.skinTint = kind ?? tint;
  else delete root.dataset.skinTint;
  syncThemeColor();
  // A dev build hands the skin sheets over as links that may still be loading:
  // the token reads once more on the next frame, when the page can paint.
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(syncThemeColor);
  try {
    // A phone-only skin worn as its stand-in stays stored: the person's choice
    // reaches the iPhone app unchanged.
    const kept = getStore()?.getItem(SKIN_KEY);
    if (!phoneSkinStandIn(kept) || resolveStoredSkin(kept, readSkinAuto(getStore()), prefersDarkScheme()) !== id) getStore()?.setItem(SKIN_KEY, id);
    if (tint) getStore()?.setItem(SKIN_TINT_KEY, tint);
    else getStore()?.removeItem(SKIN_TINT_KEY);
  } catch {
    /* quota / private mode — the skin still applies for this session */
  }
  // The one surface CSS cannot reach: on Windows the caption buttons sit in a
  // native overlay the main process paints. Left at the default it stays
  // Midnight-black on a light skin — the "black block in the top-right
  // corner" of issue #454. Best-effort: a browser tab or an older desktop
  // build has no bridge, and the skin still applies without it.
  try {
    void window.ogb?.applySkin?.(id)?.catch(() => undefined);
  } catch {
    /* no bridge */
  }
}
