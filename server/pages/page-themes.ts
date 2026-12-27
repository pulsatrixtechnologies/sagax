// The whole look of each person, by revision: what a preview's address
// refers to instead of carrying it (src/lib/page-theme.ts, `s=`). Kept in
// published-pages-looks.json beside the looks, where an older build ignores
// it: the looks stay within what that build reads. A few revisions per
// person, so two computers in different themes do not undo each other. Pure.
import { PAGE_LOOK_TOKENS, sanitizeLookTokens, type PageLook, type PageLookTokens } from "../../src/lib/page-look.ts";
import { themeRevision, themeTokens } from "../../src/lib/page-theme.ts";
import { WIDGET_CORE_TOKENS, type WidgetThemeTokens } from "../../src/lib/widget-kit.ts";

/** One person's themes: the revision their look wears in each scheme, and
 * the tokens of the last few revisions (all but the core ones), newest first. */
export interface PersonThemes {
  light?: string;
  dark?: string;
  kept: Array<{ revision: string; tokens: WidgetThemeTokens }>;
}

/** Two schemes a look, four looks a person. */
const KEPT = 8;
/** The largest look (JSON) a build from before the themes reads back. */
const LOOK_MAX = 8 * 1024;
const LOOK_TOKENS = new Set<string>([...WIDGET_CORE_TOKENS, "--color-app", "--color-control", "--color-popover-border", "--color-accent-border"]);
const SCHEMES = ["light", "dark"] as const;

/** One person's themes from the file. A broken entry is dropped, never an
 * error: their app sends the look again. */
export function readThemes(value: unknown): PersonThemes {
  const record = value && typeof value === "object" ? value as { light?: unknown; dark?: unknown; kept?: unknown } : {};
  const kept = (Array.isArray(record.kept) ? record.kept : []).slice(0, KEPT).flatMap((entry: unknown) => {
    const tokens = themeTokens((entry as { tokens?: Record<string, unknown> } | null)?.tokens);
    return Object.keys(tokens).length ? [{ revision: themeRevision(tokens), tokens }] : [];
  });
  const worn = (revision: unknown) => typeof revision === "string" && kept.some((theme) => theme.revision === revision) ? revision : undefined;
  const light = worn(record.light);
  const dark = worn(record.dark);
  return { ...(light ? { light } : {}), ...(dark ? { dark } : {}), kept };
}

/** A look as the file keeps it: what an older build reads, and its themes.
 * Null when the first part is too big. */
export function splitLook(look: PageLook, before: PersonThemes): { look: PageLook; themes: PersonThemes } | null {
  const slim: PageLook = { ...look };
  const themes: PersonThemes = { kept: [] };
  for (const scheme of SCHEMES) {
    const tokens = look[scheme];
    if (!tokens) continue;
    const entries = PAGE_LOOK_TOKENS.filter((name) => tokens[name] !== undefined).map((name) => [name, tokens[name]!] as const);
    slim[scheme] = Object.fromEntries(entries.filter(([name]) => LOOK_TOKENS.has(name))) as PageLookTokens;
    const theme = themeTokens(tokens);
    if (!Object.keys(theme).length) continue;
    themes[scheme] = themeRevision(theme);
    themes.kept.push({ revision: themes[scheme], tokens: theme });
  }
  if (JSON.stringify(slim).length > LOOK_MAX) return null;
  const fresh = new Set(themes.kept.map((theme) => theme.revision));
  themes.kept = [...themes.kept, ...before.kept.filter((theme) => !fresh.has(theme.revision))].slice(0, KEPT);
  return { look: slim, themes };
}

/** The tokens a preview is drawn with: its address's own over the theme it
 * refers to. */
export function resolveSkin(themes: PersonThemes, skin: WidgetThemeTokens | undefined, revision: string | undefined): WidgetThemeTokens | undefined {
  const theme = revision === undefined ? undefined : themes.kept.find((entry) => entry.revision === revision);
  return theme ? { ...theme.tokens, ...skin } : skin;
}

/** The look whole again. */
export function joinLook(look: PageLook, themes: PersonThemes): PageLook {
  const whole: PageLook = { ...look };
  for (const scheme of SCHEMES) {
    if (look[scheme]) whole[scheme] = sanitizeLookTokens(resolveSkin(themes, look[scheme], themes[scheme]));
  }
  return whole;
}
