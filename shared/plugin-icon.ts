// Where a plugin's site mark comes from (#10462): the Sagax server itself,
// never a third-party icon service. The page asks this server, and the server
// takes the mark once from the plugin's own domain and keeps it
// (server/plugins/plugin-site-icon.ts), so showing a plugin's icon tells no
// one outside which plugin domains are on screen.

export const PLUGIN_ICON_PATH = "/api/plugins/icon";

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