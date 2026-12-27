// The default theme of a bot's page (2026-10-28): "les pages que les bots
// créent doivent avoir un style qui s'accorde à l'app". Every page the
// server serves in its sandboxed frame (server/pages/published-pages-render.ts
// pageDocument) carries this stylesheet inline, so it needs no request and
// keeps the same CSP: the person's skin tokens (light and dark), the app's
// Geist face as a data: font, plain content styled (headings, lists,
// tables, code), the widget kit's components (cards, badges, buttons,
// statistics, bar chart) and a centered layout with a reading width.
//
// It is a base, never a cage: everything sits in the `sagax-theme` cascade
// layer, and any rule of the page's own (unlayered) wins over it whatever
// its specificity. A Markdown page has no style of its own and follows the
// theme entirely. Pure: no DOM, read by the server and the app.
import {
  WIDGET_CORE_TOKENS,
  WIDGET_KIT_CSS,
  WIDGET_THEME_TOKENS,
  contentThemeVars,
  cssDeclarations,
  fallbackWidgetTokens,
  onSpacingScale,
  safeTokenValue,
  sanitizeWidgetTokens,
  spacingUnitPx,
  type WidgetThemeTokens,
} from "./widget-kit.ts";
import { DESIGN_CANVAS_CSS } from "./design-systems.ts";

export type PageScheme = "light" | "dark";
export type PageThemeKind = "html" | "markdown" | "presentation" | "design";

/** The cascade layer the theme sits in: a page's own rules always win. */
export const PAGE_THEME_LAYER = "sagax-theme";
/** The id of the theme's <style> element in a page's document. */
export const PAGE_THEME_STYLE_ID = "sagax-page-theme";

/** The skin's glow at the top of the ground, one screen high, as the app
 * draws it behind a conversation; `none` on most skins and on paper. */
const PAGE_GLOW = "background-image:var(--page-glow,none);background-size:100% 100vh;background-repeat:no-repeat;";

/** The page layout over the widget kit: the ground, a centered column of
 * reading width, a page's type scale and spacing. */
export const PAGE_BASE_CSS = onSpacingScale([
  // the ground is the body's: it paints the whole canvas, and a page that
  // sets its own body background replaces it everywhere
  "html{-webkit-text-size-adjust:100%;text-size-adjust:100%}",
  "body{--page-width:960px;max-width:var(--page-width);margin:0 auto;padding:40px 24px 64px;overflow-x:visible;background:var(--background);" + PAGE_GLOW + "color:var(--foreground);font-size:15px;line-height:24px}",
  "body.narrow,body.prose{--page-width:720px}body.wide{--page-width:1200px}body.full{--page-width:none}",
  "@media (max-width:640px){body{padding:24px 16px 48px}}",
  "h1{margin:0 0 12px;font-size:28px;line-height:34px;font-weight:600;letter-spacing:-.02em}",
  "h2{margin:32px 0 12px;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.01em}",
  "h3{margin:24px 0 8px;font-size:16px;line-height:24px;font-weight:600}h4{margin:20px 0 6px;font-size:14px;line-height:20px;font-weight:600}",
  "p{margin:0 0 14px}.lead{font-size:17px;line-height:26px}",
  ":where(ul,ol,blockquote,pre,table,.table-wrap,.bar-chart,.list,.alert,.tabs){margin-bottom:16px}:where(li){margin:4px 0}",
  ":where(pre){padding:12px 14px;font-size:13px;line-height:20px}code{font-size:13px}",
  ":where(table:not(.table)){font-size:14px}.table{font-size:14px}",
  ".page-header{margin-bottom:24px}.page-header>.eyebrow{margin-bottom:6px}.page-header>p:last-child{margin-bottom:0}",
  ".card{margin:0 0 16px}.card+.card{margin-top:0}.grid>.card,.grid-2>.card,.grid-3>.card,.row>.card,.stack>.card{margin:0}",
  ".grid,.grid-2,.grid-3,.stack{margin-bottom:16px}.card-content>:last-child,.card>:last-child{margin-bottom:0}",
  ".separator,hr{margin:32px 0}",
  "@media (max-width:640px){.grid-2,.grid-3{grid-template-columns:minmax(0,1fr)}}",
].join(""));

/** What our own Markdown adds: its wrapper of tables, task items, the
 * address of an image, a struck word. */
const MARKDOWN_CSS = ".table-wrap{overflow-x:auto}.table-wrap>table{margin:0}li.task{list-style:none;margin-inline-start:-1.2em}del{color:var(--subtle-foreground)}.url{color:var(--muted-foreground);word-break:break-all}";

/** A presentation: one full-height slide per screen, the theme's colors. */
const PRESENTATION_CSS = "html{scroll-snap-type:y mandatory;scroll-behavior:smooth}"
  + "body{background-repeat:repeat-y;max-width:none;margin:0;padding:0;font-size:clamp(16px,2.4vw,30px);line-height:1.45}"
  + ".slide{position:relative;box-sizing:border-box;height:100vh;scroll-snap-align:start;display:flex;flex-direction:column;justify-content:center;padding:6vh 8vw;border-bottom:1px solid var(--border);overflow:hidden}"
  + ".slide h1{font-size:2.2em;line-height:1.15;margin:0 0 .4em}.slide h2{font-size:1.6em;line-height:1.2;margin:0 0 .4em}.slide h3{font-size:1.2em;margin:0 0 .4em}.slide p,.slide li{font-size:1em;line-height:1.45}.slide ul,.slide ol{margin:.3em 0}"
  + ".slide pre{font-size:.7em;line-height:1.45}.slide code{font-size:.9em}"
  + "footer{position:absolute;inset-inline-end:3vw;bottom:2.5vh;display:flex;align-items:center;gap:.6em;font-size:14px;line-height:20px;color:var(--muted-foreground)}"
  + ".nav{display:inline-block;min-width:32px;height:32px;border:1px solid var(--border);border-radius:var(--radius-pill);text-align:center;line-height:30px;font-size:22px;text-decoration:none;color:inherit}.nav:hover{background:var(--accent)}";

/** The steps of the skin's spacing scale, and its corners. Pages only: a widget
 * keeps the kit's own `--radius` (contentThemeVars). The skin's `--radius-lg` and
 * `--radius-xl` are the same tokens the app paints with. */
function pageFrameVars(from: WidgetThemeTokens): string {
  const lg = safeTokenValue(from["--radius-lg"]) ?? "0.5rem";
  const xl = safeTokenValue(from["--radius-xl"]) ?? "0.75rem";
  const unit = spacingUnitPx(from);
  const steps = [1, 2, 3, 4, 5, 6, 8, 10, 12].map((step) => `--space-${step}:${Number((unit * step).toFixed(3))}px`).join(";");
  return `--radius:${lg};--radius-card:${xl};--radius-lg:${lg};--radius-xl:${xl};--radius-sm:${lg};${steps}`;
}

/** Unlayered, and only while the page wears the application style: the
 * ground, the type and the control corners follow the app. A page's own
 * style leaves this out, so its CSS wins as before. */
export const PAGE_APPLICATION_BRIDGE_CSS = [
  "html[data-appearance=\"application\"] body{background:var(--background);" + PAGE_GLOW + "color:var(--foreground);font-family:var(--font-sans)}",
  "html[data-appearance=\"application\"] :is(h1,h2,h3,h4){font-family:var(--font-sans);color:var(--foreground);letter-spacing:-0.01em;text-transform:none}",
  "html[data-appearance=\"application\"] :is(button,input,select,textarea,table){font-family:var(--font-sans)}",
  "html[data-appearance=\"application\"] :is(button,input,select,textarea){border-radius:var(--radius)}",
].join("");

/** The `:root` rules of the theme. With a scheme: that scheme only, from
 * the person's skin tokens when the app sent them, else from the fallback
 * skin of that scheme. Without one (a reading link): light, and dark when
 * the reader's system is dark, from the look the server draws the page in
 * (`schemes`, src/lib/page-look.ts): the reader's own, else its person's. */
export function pageThemeVars(scheme?: PageScheme, tokens?: WidgetThemeTokens, schemes?: Partial<Record<PageScheme, WidgetThemeTokens>>): string {
  const rule = (from: WidgetThemeTokens) => `:root{${cssDeclarations(contentThemeVars(from, "page").vars)};${pageFrameVars(from)}}`;
  // printed (Download PDF), a page is always on white, whatever the screen
  const print = `@media print{${rule(fallbackWidgetTokens("light"))}}`;
  if (scheme) {
    const skin = tokens ? sanitizeWidgetTokens(tokens) : {};
    return `${rule({ ...fallbackWidgetTokens(scheme), ...skin, "--code-color-scheme": scheme })}${print}`;
  }
  const of = (which: PageScheme) => ({ ...fallbackWidgetTokens(which), ...sanitizeWidgetTokens(schemes?.[which] ?? {}), "--code-color-scheme": which });
  return `${rule(of("light"))}@media screen and (prefers-color-scheme:dark){${rule(of("dark"))}}:root{color-scheme:light dark}${print}`;
}

/** The whole stylesheet of a page: the font, then the theme in its layer.
 * `font` is an @font-face rule (widgetFontFace), "" when none is there;
 * `schemes` the page's person's own tokens for a reading link (light and
 * dark, by the reader's system);
 * `extra` more rules of the server's own, in the layer (a presentation's
 * print sheet). */
export function pageThemeCss(input: { kind: PageThemeKind; scheme?: PageScheme; tokens?: WidgetThemeTokens; schemes?: Partial<Record<PageScheme, WidgetThemeTokens>>; font?: string; extra?: string }): string {
  const extra = input.kind === "markdown" ? `body{--page-width:720px}${MARKDOWN_CSS}`
    : input.kind === "presentation" ? `${MARKDOWN_CSS}${PRESENTATION_CSS}`
    : input.kind === "design" ? DESIGN_CANVAS_CSS : "";
  return `${input.font ?? ""}@layer ${PAGE_THEME_LAYER}{${pageThemeVars(input.scheme, input.tokens, input.schemes)}${WIDGET_KIT_CSS}${PAGE_BASE_CSS}${extra}${input.extra ?? ""}}`;
}

/** The <style> element a page's document starts with. */
export function pageThemeStyle(input: Parameters<typeof pageThemeCss>[0]): string {
  return `<style id="${PAGE_THEME_STYLE_ID}">${pageThemeCss(input)}</style>`;
}

// The person's look travels with the app's preview address (`s=`), as the
// theme does (`theme=`): base64url of a JSON object. Once the server has the
// whole look (PUT /api/pages/look, src/lib/page-look-sync.ts) the address
// names it by its revision (`@`) and carries only the core tokens, which can
// differ where the page is drawn (a bot's accent, the contrast switch). Until
// then it carries the values themselves, what shows most first, without those
// the fallback skin gives anyway. The server reads only the token names it
// knows and only values safeTokenValue accepts, so the parameter can never
// write anything but a color, a length, a shadow, a gradient, a duration or a
// font list into the page's style.

/** At most this many characters of `s=`, whatever the size of the theme. */
export const SKIN_PARAM_MAX = 4096;
// Leave room for the origin, frame path, ticket and options. Keep accepting
// the full parameter from older clients.
const SKIN_WRITE_MAX = SKIN_PARAM_MAX - 512;

const REVISION_KEY = "@";
const REVISION = /^[a-z0-9]{1,24}$/;
const CORE: ReadonlySet<string> = new Set(WIDGET_CORE_TOKENS);

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What `s=` says, in the order it is given up when it does not fit. */
function skinEntries(tokens: WidgetThemeTokens | undefined, coreOnly: boolean): Array<[string, string]> {
  const safe = sanitizeWidgetTokens(tokens ?? {});
  const scheme = safe["--code-color-scheme"];
  const shipped = scheme === "light" || scheme === "dark" ? fallbackWidgetTokens(scheme) : {};
  return WIDGET_THEME_TOKENS.flatMap((name): Array<[string, string]> => {
    const value = safe[name];
    if (value === undefined || (!CORE.has(name) && (coreOnly || value === shipped[name]))) return [];
    return [[name, value]];
  });
}

const encodeEntries = (entries: Array<[string, string]>) => base64url(new TextEncoder().encode(JSON.stringify(Object.fromEntries(entries))));

/** Whether an address can carry every token of a look by itself. */
export function skinTokensFit(tokens: WidgetThemeTokens | undefined): boolean {
  return encodeEntries(skinEntries(tokens, false)).length <= SKIN_WRITE_MAX;
}

/** The app tokens as the `s=` value; "" when there is nothing to send.
 * `revision` names the look the server already has (themeRevision): the
 * rest of the tokens then stays there. Never over SKIN_PARAM_MAX. */
export function encodeSkinTokens(tokens: WidgetThemeTokens | undefined, revision?: string): string {
  const reference: Array<[string, string]> = revision !== undefined && REVISION.test(revision) ? [[REVISION_KEY, revision]] : [];
  const entries = skinEntries(tokens, reference.length > 0);
  if (!entries.length && !reference.length) return "";
  let value = encodeEntries([...reference, ...entries]);
  while (value.length > SKIN_WRITE_MAX) {
    entries.pop();
    value = encodeEntries([...reference, ...entries]);
  }
  return value;
}

function readSkinParam(value: string | null | undefined): Record<string, unknown> | undefined {
  if (!value || value.length > SKIN_PARAM_MAX || !/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** Read `s=` back: only the known tokens with safe values; undefined for
 * anything else (empty, too long, not base64url, not a JSON object). */
export function decodeSkinTokens(value: string | null | undefined): WidgetThemeTokens | undefined {
  const param = readSkinParam(value);
  if (!param) return undefined;
  const tokens = sanitizeWidgetTokens(param);
  // An empty override map still forwards the revision through the wrapper.
  const revision = param[REVISION_KEY];
  return Object.keys(tokens).length || (typeof revision === "string" && REVISION.test(revision)) ? tokens : undefined;
}

/** The look an `s=` value refers to, when it names one. */
export function skinRevision(value: string | null | undefined): string | undefined {
  const revision = readSkinParam(value)?.[REVISION_KEY];
  return typeof revision === "string" && REVISION.test(revision) ? revision : undefined;
}

/** The part of a look an address can leave to the server: every token but
 * the core ones. */
export function themeTokens(tokens: Partial<Record<string, unknown>> | undefined): WidgetThemeTokens {
  return Object.fromEntries(Object.entries(sanitizeWidgetTokens(tokens ?? {})).filter(([name]) => !CORE.has(name)));
}

/** The revision of that part, the same in the app and on the server for the
 * same values. A name for a look, not a secret. Pure. */
export function themeRevision(tokens: Partial<Record<string, unknown>> | undefined): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  const text = JSON.stringify(Object.entries(themeTokens(tokens)));
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
}

/** The token names `s=` may carry (for the tests and the iOS port). */
export const SKIN_TOKEN_NAMES: readonly string[] = WIDGET_THEME_TOKENS;
