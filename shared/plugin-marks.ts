// Which site stands for an app or a marketplace plugin, and its logo when
// that icon is not the site's favicon (#10491): the page derives a row's
// icon domain from here (src/lib/plugins-model.ts), and the server reads the
// same source to decide which domains its site-mark route answers for
// (server/plugins/plugin-known-domains.ts). One copy of the rule.
import { appKey } from "./readable-name.ts";

/** The host of an address, null when it is not one. */
export function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Apps known by name (appKey) whose MCP address says nothing of the
 * provider: the site that carries their logo. A claude.ai connector has no
 * address at all, only this name. Google's own apps all share the "G"
 * favicon of their subdomains, so they name their product mark too. */
const GOOGLE_MARK = (product: string) => `https://ssl.gstatic.com/images/branding/product/2x/${product}_2020q4_48dp.png`;
const KNOWN_APPS: ReadonlyArray<[RegExp, string, string?]> = [
  [/^gmail$/, "mail.google.com", GOOGLE_MARK("gmail")],
  [/^(google)?drive$/, "drive.google.com", GOOGLE_MARK("drive")],
  [/^(google)?calendar$|^gcal$/, "calendar.google.com", GOOGLE_MARK("calendar")],
  [/^googledocs$/, "docs.google.com", GOOGLE_MARK("docs")],
  [/^googlesheets$/, "sheets.google.com", GOOGLE_MARK("sheets")],
  [/^microsoft365$|^office365$|^m365$/, "microsoft365.com"],
  [/^outlook(exchange)?$/, "outlook.com"],
  [/^(microsoft)?teams$/, "teams.microsoft.com"],
  [/^sharepoint$/, "sharepoint.com"],
  [/^onedrive$/, "onedrive.live.com"],
  [/^github(github)?$/, "github.com"],
  [/^notion$/, "notion.so"],
  [/^slack$/, "slack.com"],
  [/^twilio(docs)?$/, "twilio.com"],
  [/^canva$/, "canva.com"],
  [/^stripe$/, "stripe.com"],
  [/^context7$/, "context7.com"],
  [/^tailscale$/, "tailscale.com"],
];

/** Every site the table above can name. An account connector row has only a
 * name, so its site comes from this table alone; the server's known-domain
 * set reads the same table (server/plugins/plugin-known-domains.ts), so the
 * page and the server grow together when a row is added here. */
export const KNOWN_APP_SITES: readonly string[] = KNOWN_APPS.map((entry) => entry[1]);

/** MCP hosts that are not the provider's site (their favicon is a generic
 * globe), mapped to the site that has the logo. */
const KNOWN_MCP_HOSTS: Readonly<Record<string, string>> = {
  "api.githubcopilot.com": "github.com",
  "gmailmcp.googleapis.com": "mail.google.com",
  "drivemcp.googleapis.com": "drive.google.com",
  "calendarmcp.googleapis.com": "calendar.google.com",
};

/** The mark of an app known by its name, its MCP address, or both: the
 * site whose icon is its logo, and the logo itself when that icon is not
 * (Google's apps). A known MCP host first, then a known app name, then the
 * host without its "mcp." part (mcp.twilio.com is twilio.com, whose favicon
 * is the logo), then the host itself; no site without either. */
export function providerMark(name: string, url?: string | null): { site: string | null; logo: string | null } {
  const host = hostOf(url ?? undefined);
  const key = appKey(name);
  const byHost = host ? KNOWN_MCP_HOSTS[host] : undefined;
  const known = KNOWN_APPS.find(([pattern, site]) => (byHost ? site === byHost : key !== "" && pattern.test(key)));
  if (known) return { site: known[1], logo: known[2] ?? null };
  if (byHost) return { site: byHost, logo: null };
  if (!host) return { site: null, logo: null };
  const labels = host.split(".");
  const at = labels.lastIndexOf("mcp");
  return { site: at >= 0 && labels.length - at - 1 >= 2 ? labels.slice(at + 1).join(".") : host, logo: null };
}

/** Sites that host code for every project: a plugin whose homepage is its
 * repository there would wear that host's logo, which is not its own. */
const CODE_HOSTS = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);

/** A marketplace plugin's real mark (2026-10-28: most showed the generic
 * puzzle): the icon its entry declares, else its homepage's site (its
 * favicon), else the app it is named for (github is GitHub's mark), else
 * none. A homepage on a code host only counts for that host's own app. */
export function pluginMark(plugin: { name: string; homepage?: string; icon?: string }): { logo: string | null; site: string | null } {
  const known = providerMark(plugin.name);
  const icon = plugin.icon && /^https:\/\//i.test(plugin.icon) ? plugin.icon : null;
  const host = hostOf(plugin.homepage)?.replace(/^www\./, "") ?? null;
  const site = host && !(CODE_HOSTS.has(host) && known.site !== host) ? host : null;
  if (icon) return { logo: icon, site: site ?? known.site };
  if (site) return { logo: known.site === site ? known.logo : null, site };
  return known;
}
