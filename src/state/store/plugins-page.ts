// The page a link opens in Connect apps. Moved out of model.ts so that
// file stays under its size pin (scripts/testing/file-size-ratchet.test.ts).

/** A link that opens Connect apps on one tab: Pages (published pages),
 * Providers (the old name "accounts" still leads there, see togglePlugins),
 * Sources or Bots (Browse Bots, 2026-10-29: openBotCatalog leads there).
 * A kind (skills, connectors, plugins) scrolls the manage page to that
 * section. [M-20261211-003] The window opens on the catalog; "manage" opens
 * the manage page (what a "Manage" link meant), "mac-messages" the Messages
 * page of This Mac. */
export type PluginsPage =
  | "manage"
  | "mac-messages"
  | "pages"
  | "providers"
  | "sources"
  | "bots"
  | "skills"
  | "connectors"
  | "plugins";

/** What togglePlugins accepts. "accounts" is the old name of Providers
 * and is stored as "providers". */
export type PluginsPageRequest = PluginsPage | "accounts";
