// Where a plugin's site mark comes from (#10462): the Sagax server itself,
// never a third-party icon service. The page asks this server, and the server
// takes the mark once from the plugin's own domain and keeps it
// (server/plugins/plugin-site-icon.ts), so showing a plugin's icon tells no
// one outside which plugin domains are on screen.

export const PLUGIN_ICON_PATH = "/api/plugins/icon";

/** The sites of the page's own built-in rows (the Grok connector rows, Whop,
 * Tailscale), beside the reviewed catalog and the installed servers: the page
 * writes them here and the server's known-domain check reads the same list
 * (#10491), so one source names them for both. */
export const GROK_CONNECTORS_DOMAIN = "grok.com";
export const WHOP_DOMAIN = "whop.com";
export const TAILSCALE_DOMAIN = "tailscale.com";
export const BUILT_IN_PLUGIN_ICON_DOMAINS: readonly string[] = [GROK_CONNECTORS_DOMAIN, WHOP_DOMAIN, TAILSCALE_DOMAIN];

/** A domain is a bare hostname: no scheme, no path, no port, no userinfo. */
export function pluginIconDomain(value: string): string | null {
  const domain = value.trim().toLowerCase();
  if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) return null;
  // a bare number is an address, never a plugin's domain
  if (/^[0-9.]+$/.test(domain)) return null;
  return domain;
}

/** The same-origin address the page draws a plugin's site mark from. */
export function pluginIconSrc(domain: string): string {
  return `${PLUGIN_ICON_PATH}?domain=${encodeURIComponent(domain)}`;
}