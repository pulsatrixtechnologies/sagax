// #6409 (D-20261206-008): a plugin can declare, for a version, an action
// the person must take once that version is installed (reconnect, grant a
// permission, fill a new setting). After the update the person sees ONE
// card that names the plugin, says what to do and opens the place to do it:
// once per person and per plugin version, through the card surface that
// already carries a per-person dismissal (the keyed ask_choice question card
// with its "Done" and "Not for me" choices, server/turns/person-item-cards.ts).
//
// The plugin's entry in its marketplace manifest declares it
// (`requiresAction`, kept raw by server/plugins/plugin-sources.ts and checked
// here). The card says the place to go: the plugin's page, or the address it
// links to.
//
// The card is plain text: a third-party marketplace's words are shown as
// words, never as Markdown (the card's question is drawn by the chat's
// Markdown renderer). The text loses the characters that would make a link,
// a picture, code, emphasis or a table, and the ampersand that starts a
// character reference (the renderer decodes `&#58;` to a colon, then links
// the decoded text), and a text that holds an address is not a declaration
// (the address belongs in `opens`). The plugin's name loses the same
// characters and its address is broken up. `opens` is read with manifestUrl
// (https, no credentials, normalized, bounded after normalization), nothing
// may ride with it (no space, no newline), and a picture or a player is not
// a place.
//
// Pure: no store, no clock.

import { bareImageKind, bareMediaKind } from "./bare-image-urls.ts";
import { MANIFEST_URL_MAX, manifestUrl } from "./manifest-url.ts";
import { youtubeVideoId } from "./video-widget.ts";

/** One short sentence: a longer text is not a declaration. */
export const PLUGIN_ACTION_TEXT_MAX = 200;

export type PluginActionKind = "reconnect" | "permission" | "setting";

/** The declaration as it is written, before it is checked. */
export interface PluginActionDeclaration {
  kind?: unknown;
  text?: unknown;
  /** the place the card's action opens: "page" (the plugin's page) or an https address */
  opens?: unknown;
  /** the versions it applies to: one version, or "*" (every version). Absent: every version. */
  appliesTo?: unknown;
}

/** The action as it is shown on the card. */
export interface PluginAction {
  kind: PluginActionKind;
  /** one short sentence: what to do, as plain words */
  text: string;
  /** the place the card's action opens: "page" (the plugin's page) or a normalized https address */
  opens: "page" | string;
}

/** #6409: the version part of an item key (`plugin:<scope>:<target>:<id>`),
 * and the card key of one plugin version's action card: `plugin@version` for
 * one version (`appliesTo` names it), `plugin@*` when the declaration applies
 * to every version. */
export function pluginIdOfItemKey(key: string): string {
  return key.split(":").slice(3).join(":");
}

export function pluginActionCardKey(pluginId: string, version: string | undefined): string {
  return `${pluginId}@${version ?? "*"}`;
}

// What Markdown (and the chat's renderer: math, tables, LaTeX delimiters)
// reads as markup on one line that never starts the line: links and pictures
// ([ ]), autolinks and HTML (<), character references (&: `&#58;`, `&colon;`
// and `&lpar;` are drawn as the characters they name, and an address spelled
// with them is linked), code (`), emphasis (*, ~), escapes and LaTeX (\),
// math ($), tables (|). An underscore inside a word stays (API_KEY): only one
// at a word's edge can open emphasis.
const MARKUP = /[[\]<&`*~\\$|]|_(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])_/gu;
/** An address in the words: any scheme (https://, sagax://) or a www. host
 * (anywhere: the autolink reads one after an underscore or any punctuation). */
const ADDRESS = /:\/\/|www\./i;
/** A version shown on the card: the usual version characters only. */
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;

/** A marketplace's words as plain text on one line: whitespace collapsed,
 * markup characters gone. */
export function pluginActionWords(value: string): string {
  return value.replace(/\s+/g, " ").replace(MARKUP, "").replace(/\s+/g, " ").trim();
}

/** Plain words with any address in them broken up, never linked: the card's
 * title (the plugin's name) and a hand-made action's words. */
function unlinkedWords(value: string): string {
  return pluginActionWords(value).replace(/:\/\//g, ": //").replace(/www\./gi, "www ");
}

/** The place a declaration opens, read with manifestUrl (https only, no
 * credentials, normalized, at most 500 characters before and after): undefined when it is not
 * one, when anything rides with it (a space, a newline, more text), or when
 * the chat would draw it as a picture or a player. */
export function pluginActionAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  // oxlint-disable-next-line no-control-regex -- a control character never rides with an address
  if (/[\s\u0000-\u001f\u007f]/.test(raw)) return undefined;
  const href = manifestUrl(raw, true);
  // an address that grows past the bound when normalized (percent-encoded) is refused here, not dropped by the card
  if (!href || href.length > MANIFEST_URL_MAX || bareImageKind(href) || bareMediaKind(href) || youtubeVideoId(href)) return undefined;
  return href;
}

/** Read one declaration (a marketplace entry's `requiresAction`): null when it is not one (an unknown kind, no text,
 * a text that holds an address, a place that is neither "page" nor an https address). */
export function pluginActionOf(value: unknown): PluginAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as PluginActionDeclaration;
  if (raw.kind !== "reconnect" && raw.kind !== "permission" && raw.kind !== "setting") return null;
  const text = typeof raw.text === "string" ? pluginActionWords(raw.text) : "";
  if (!text || text.length > PLUGIN_ACTION_TEXT_MAX || ADDRESS.test(text)) return null;
  if (raw.opens === "page") return { kind: raw.kind, text, opens: "page" };
  const opens = pluginActionAddress(raw.opens);
  return opens ? { kind: raw.kind, text, opens } : null;
}

/** The action the version `version` needs, when the declaration names that
 * version (`appliesTo` absent or "*" names every version). Undefined when it
 * does not, or when the declaration is not one: the update raises no card. */
export function pluginActionFor(declaration: PluginActionDeclaration, version: string | undefined): PluginAction | undefined {
  const applies = declaration.appliesTo;
  if (applies !== undefined && applies !== "*" && applies !== version) return undefined;
  return pluginActionOf(declaration) ?? undefined;
}

/** #6409: the one keyed card of a plugin version's action, as the item card
 * path (server/turns/person-item-cards.ts) raises it: its scope (the card
 * key's prefix, `plugin@version`, with the plugin's name as the title) and its
 * one item: the plugin's name, the version, what to do, and the address to
 * open when the place is one, alone on its line as its own link. All of it
 * plain text (the action is read again here, so a hand-made one is too). */
export function pluginActionCard(pluginId: string, name: string, version: string, action: PluginAction): { scope: { routineId: string; routineName: string }; items: [{ text: string }] } {
  const title = unlinkedWords(name);
  const shown = VERSION.test(version) ? ` ${version}` : "";
  // a hand-made action's address is broken up, never linked (a read one has none)
  const text = unlinkedWords(action.text);
  const address = action.opens === "page" ? undefined : pluginActionAddress(action.opens);
  const link = address ? `\n\n<${address}>` : "";
  return { scope: { routineId: pluginActionCardKey(pluginId, version), routineName: title }, items: [{ text: `${title}${shown}: ${text}${link}` }] };
}
