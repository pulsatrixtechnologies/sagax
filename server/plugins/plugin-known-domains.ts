// Which domains the plugin site-mark route answers for (#10491): the ones
// the page can ask for, read from the same sources the page reads them from.
// The reviewed catalog (shared/plugin-catalog.ts) names a domain per entry;
// an installed MCP server's row asks for its provider's site, worked out by
// the one mark derivation the page also uses (shared/plugin-marks.ts); a
// marketplace plugin's row asks for its entry's homepage site or the app it
// is named for; an account connector row (a name and nothing else) asks for
// the site the same mark table names for it, so every site the table can
// name is in the set; the page's built-in rows (shared/plugin-icon.ts) name
// their own sites; and a product's row asks for the domain its console icon
// carries (shared/person-products.ts). A domain outside this set gets no
// fetch at all: the route answers 404 before any request leaves the server.
import type { PersonProduct } from "../../shared/person-products.ts";
import { PLUGIN_CATALOG } from "../../shared/plugin-catalog.ts";
import { BUILT_IN_PLUGIN_ICON_DOMAINS } from "../../shared/plugin-icon.ts";
import { KNOWN_APP_SITES, hostOf, providerMark } from "../../shared/plugin-marks.ts";
import type { RequestAuth } from "../auth/request-auth.ts";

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
  // an account connector has only a name: its row's site is whatever the
  // shared mark table names for it, so every site the table can name is in.
  for (const site of KNOWN_APP_SITES) add(site);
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

/** The domains the person's Perspicax products' rows ask for: the icon
 * domain of each product and of its line, as the console serves them. */
export function knownProductIconDomains(products: readonly PersonProduct[]): Set<string> {
  const domains = new Set<string>();
  for (const product of products) {
    for (const icon of [product.icon, product.group?.icon]) {
      const domain = icon?.domain?.trim().toLowerCase();
      if (domain) domains.add(domain);
    }
  }
  return domains;
}

export interface IconDomainGateDeps {
  /** The installed MCP servers, as the config lists them. */
  servers: () => Iterable<{ name?: string; url?: string }>;
  /** The marketplace plugins' entries. */
  marketplaces: () => Iterable<{ name?: string; homepage?: string }>;
  /** The person the caller is, when the caller is one with products. */
  owner: (auth: RequestAuth) => { principalId: string } | null;
  /** The person's Perspicax products, from the console's own list. */
  products: (principalId: string) => Promise<readonly PersonProduct[] | null>;
}

/** The icon route's known-domain check (#10498 rework): the domains the
 * page's rows derive from the shared sources, plus the domains the caller's
 * own Perspicax products name (their console icon's domain), which no static
 * list can carry. */
export function pluginIconDomainGate(deps: IconDomainGateDeps): (domain: string, auth: RequestAuth) => Promise<boolean> {
  return async (domain, auth) => {
    if (knownPluginIconDomains({ servers: deps.servers(), marketplaces: deps.marketplaces() }).has(domain)) return true;
    const owner = deps.owner(auth);
    if (!owner) return false;
    const products = await deps.products(owner.principalId);
    return products ? knownProductIconDomains(products).has(domain) : false;
  };
}