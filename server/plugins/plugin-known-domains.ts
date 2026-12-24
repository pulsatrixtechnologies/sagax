// Which domains the plugin site-mark route answers for (#10491): the ones
// the page can ask for, read from the same sources the page reads them from.
// The reviewed catalog (shared/plugin-catalog.ts) names a domain per entry;
// an installed MCP server's row asks for its provider's site, worked out by
// the one mark derivation the page also uses (shared/plugin-marks.ts);
// a marketplace plugin's row asks for its entry's homepage site or the app
// it is named for; and the page's built-in rows (shared/plugin-icon.ts)
// name their own sites. A domain outside this set gets no fetch at all: the
// route answers 404 before any request leaves the server.
import { PLUGIN_CATALOG } from "../../shared/plugin-catalog.ts";
import { BUILT_IN_PLUGIN_ICON_DOMAINS } from "../../shared/plugin-icon.ts";
import { hostOf, providerMark } from "../../shared/plugin-marks.ts";

export interface KnownDomainSources {
  /** The installed MCP servers, as the config lists them. */
  servers?: Iterable<{ name?: string; url?: string }>;
  /** The marketplace plugins' entries: their name and homepage. */
  marketplaces?: Iterable<{ name?: string; homepage?: string }>;
}

/** Every domain a plugin row can ask the site-mark route for. */
export function knownPluginIconDomains(sources: KnownDomainSources = {}): Set<string> {
  const domains = new Set<string>(BUILT_IN_PLUGIN_ICON_DOMAINS);
  const add = (host: string | null | undefined) => {
    if (host) domains.add(host.toLowerCase());
  };
  for (const entry of PLUGIN_CATALOG) {
    add(entry.domain);
    add(hostOf(entry.url));
    for (const region of entry.regions ?? []) add(hostOf(region.url));
  }
  for (const server of sources.servers ?? []) {
    const host = hostOf(server.url);
    if (!host) continue;
    add(host);
    add(providerMark(server.name ?? "", server.url).site);
  }
  for (const plugin of sources.marketplaces ?? []) {
    add(hostOf(plugin.homepage)?.replace(/^www\./, ""));
    add(providerMark(plugin.name ?? "").site);
  }
  return domains;
}
