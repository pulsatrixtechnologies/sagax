// A plugin's site mark, taken by this server from the plugin's own domain and
// kept (#10462): /favicon.ico first, else the icon the domain's home page
// names. No third-party favicon service sees which plugin domains are on
// screen; an icon that cannot be had answers null and the page falls back to
// its generic tile. Marks are kept in memory for a day (a miss for ten
// minutes), so each domain is asked once per day, not once per row.
import { pluginIconDomain } from "../../shared/plugin-icon.ts";

export interface SiteIcon {
  type: string;
  bytes: Buffer;
}

// no image/svg+xml: the server hands the bytes back same-origin, and a third
// party's svg runs script in the app's origin when opened directly (#10466 review).
const KEEPABLE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/x-icon", "image/vnd.microsoft.icon", "image/avif"]);
const MAX_ICON_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 4_000;
const KEEP_MS = 24 * 60 * 60_000;
const KEEP_MISS_MS = 10 * 60_000;
const MAX_DOMAINS = 400;

interface Kept {
  at: number;
  icon: SiteIcon | null;
}

const kept = new Map<string, Kept>();

/** Forget what is kept (tests, and a server that should re-ask). */
export function clearSiteIcons(): void {
  kept.clear();
}

// A plain page view: sites that turn away a script's default agent still
// show their own home page to a browser's.
const PAGE_HEADERS = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", accept: "text/html,image/avif,image/webp,image/*,*/*;q=0.8" };

/** Where a request actually landed. A redirect can point the fetch anywhere
 * (even an internal address), so the mark counts only when the final host is
 * still the domain itself or one of its subdomains (#10466 review). */
function onOwnNames(address: string, landed: string, domain: string): boolean {
  try {
    const host = (landed ? new URL(landed) : new URL(address)).hostname;
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

async function readIcon(address: string, domain: string, fetcher: typeof fetch): Promise<SiteIcon | null> {
  try {
    const response = await fetcher(address, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "follow", headers: PAGE_HEADERS });
    if (!response.ok) return null;
    if (!onOwnNames(address, response.url, domain)) return null;
    const type = response.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() ?? "";
    if (!KEEPABLE_TYPES.has(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) return null;
    return { type, bytes };
  } catch {
    return null;
  }
}

/** The icon a domain's home page names: the first <link rel="icon"...> (or
 * apple-touch-icon) that resolves to an address of the same domain. */
async function namedIcon(domain: string, fetcher: typeof fetch): Promise<SiteIcon | null> {
  let html: string;
  try {
    const home = `https://${domain}/`;
    const response = await fetcher(home, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "follow", headers: PAGE_HEADERS });
    if (!response.ok || !onOwnNames(home, response.url, domain)) return null;
    const type = response.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() ?? "";
    if (type && type !== "text/html" && type !== "application/xhtml+xml") return null;
    html = (await response.text()).slice(0, 200_000);
  } catch {
    return null;
  }
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]);
  for (const rel of [/rel=["']?(?:shortcut )?icon/i, /rel=["']?apple-touch-icon/i]) {
    for (const link of links) {
      if (!rel.test(link)) continue;
      // the href may carry no quotes at all (outlook.com does)
      const href = /\bhref=(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(link)?.slice(1).find((part) => part !== undefined);
      if (!href || href.startsWith("data:")) continue;
      let address: URL;
      try {
        address = new URL(href, `https://${domain}/`);
      } catch {
        continue;
      }
      // only the domain itself or one of its subdomains: a page can name any
      // host, and an address the server fetches stays on the site's own names
      const host = pluginIconDomain(address.hostname);
      if (address.protocol !== "https:" || !host || (host !== domain && !host.endsWith(`.${domain}`))) continue;
      const icon = await readIcon(address.href, domain, fetcher);
      if (icon) return icon;
    }
  }
  return null;
}

/** The mark of one domain: /favicon.ico when the site has a readable one,
 * else the icon its home page names, else null. Kept for a day. */
export async function siteIcon(domain: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<SiteIcon | null> {
  const clean = pluginIconDomain(domain);
  if (!clean) return null;
  const held = kept.get(clean);
  if (held && now - held.at < (held.icon ? KEEP_MS : KEEP_MISS_MS)) return held.icon;
  const icon = (await readIcon(`https://${clean}/favicon.ico`, clean, fetcher)) ?? (await namedIcon(clean, fetcher));
  if (kept.size >= MAX_DOMAINS) kept.clear();
  kept.set(clean, { at: now, icon });
  return icon;
}