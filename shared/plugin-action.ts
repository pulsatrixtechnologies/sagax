// #6409 (D-20261206-008): a plugin can declare, for a version, an action
// the person must take once that version is installed (reconnect, grant a
// permission, fill a new setting). After the update the person sees ONE
// card that names the plugin, says what to do and opens the place to do it:
// once per person and per plugin version, through the card surface that
// already carries a per-person dismissal (the keyed ask_choice question card
// with its "Done" and "Not for me" choices, server/turns/person-item-cards.ts).
//
// Two places declare it, and both are read here so there is one reading:
// - the marketplace entry's `requiresAction` (server/plugins/plugin-sources.ts,
//   kept raw there, checked here);
// - the plugin folder's own plugin.json `userConfig.requiresAction`
//   (server/plugins/plugin-config.ts).
//
// Pure: no store, no clock.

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
  /** one short sentence: what to do */
  text: string;
  /** the place the card's action opens: "page" (the plugin's page) or an https address */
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

/** Read one declaration (`requiresAction` of a marketplace entry or of a
 * plugin.json userConfig): null when it is not one (an unknown kind, no text,
 * a place that is neither "page" nor an https address). */
export function pluginActionOf(value: unknown): PluginAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as PluginActionDeclaration;
  if (raw.kind !== "reconnect" && raw.kind !== "permission" && raw.kind !== "setting") return null;
  const text = typeof raw.text === "string" ? raw.text.replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > PLUGIN_ACTION_TEXT_MAX) return null;
  if (raw.opens === "page") return { kind: raw.kind, text, opens: "page" };
  if (typeof raw.opens === "string" && /^https:\/\//i.test(raw.opens)) return { kind: raw.kind, text, opens: raw.opens };
  return null;
}

/** The action the version `version` needs, when the declaration names that
 * version (`appliesTo` absent or "*" names every version). Undefined when it
 * does not, or when the declaration is not one: the update raises no card. */
export function pluginActionFor(declaration: PluginActionDeclaration, version: string | undefined): PluginAction | undefined {
  const applies = declaration.appliesTo;
  if (applies !== undefined && applies !== "*" && applies !== version) return undefined;
  return pluginActionOf(declaration) ?? undefined;
}
