// A plugin's site mark, taken by this server from the plugin's own domain and
// kept (#10462): /favicon.ico first, else the icon the domain's home page
// names. No third-party favicon service sees which plugin domains are on
// screen; an icon that cannot be had answers null and the page falls back to
// its generic tile. Marks are kept in memory for a day (a miss for ten
// minutes), so each domain is asked once per day, not once per row.
//
// Every request goes through the guarded https fetch the server's other
// outgoing fetches share (server/data/guarded-fetch.ts, #10491): the
// destination guard checks every address the name resolves to BEFORE the
// request (loopback, private, link-local, this machine's own and metadata
// addresses are refused without one), the socket connects to the address that
// was checked (a rebinding DNS cannot answer differently), redirects are
// followed by hand so each hop is checked before its request. What is kept is
// bounded: a smaller cap per icon and a total byte budget, the oldest marks
// evicted first (#10491).
import type { Readable } from "node:stream";

import { pluginIconDomain } from "../../shared/plugin-icon.ts";
import { type DownloadTransport, guardedFetch } from "../data/guarded-fetch.ts";
import type { MediaProxyResolver } from "../media/media-proxy-guard.ts";

export interface SiteIcon {
  type: string;
  bytes: Buffer;
}

// no image/svg+xml: the server hands the bytes back same-origin, and a third
// party's svg runs script in the app's origin when opened directly (#10466 review).
const KEEPABLE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/x-icon", "image/vnd.microsoft.icon", "image/avif"]);
// a favicon is a few KiB; the largest one seen in the wild is ~200 KiB, so
// the cap leaves room above it (#10491, raised by the #10498 rework).
const MAX_ICON_BYTES = 256 * 1024;
// the most mark bytes kept in memory at once, every domain together (#10491).
const KEEP_BUDGET_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 4_000;
const KEEP_MS = 24 * 60 * 60_000;
const KEEP_MISS_MS = 10 * 60_000;
const MAX_DOMAINS = 400;
// a home page is never refused for its size: only its first bytes are read,
// far more than the 200 000 first characters the icon links are looked for
// in (#10498 rework).
const PAGE_HEAD_BYTES = 1024 * 1024;

interface Kept {
  at: number;
  icon: SiteIcon | null;
  bytes: number;
}

const kept = new Map<string, Kept>();
let keptBytes = 0;

/** Forget what is kept (tests, and a server that should re-ask). */
export function clearSiteIcons(): void {
  kept.clear();
  keptBytes = 0;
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

/** The body's bytes, or null once more than the cap would be read. */
async function readBounded(body: Readable, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += (chunk as Buffer).length;
    if (total > maxBytes) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** The body's first bytes, up to the cap, whatever the page's size: the rest
 * is dropped (the connection goes with it). A megabyte of bytes is always at
 * least 200 000 characters in any encoding. */
async function readPrefix(body: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    chunks.push(chunk as Buffer);
    total += (chunk as Buffer).length;
    if (total >= maxBytes) break;
  }
  body.destroy();
  return Buffer.concat(chunks);
}

interface FetchOptions {
  transport?: DownloadTransport;
  resolver?: MediaProxyResolver;
}

async function readIcon(address: string, domain: string, options: FetchOptions, maxBytes = MAX_ICON_BYTES): Promise<SiteIcon | null> {
  try {
    const result = await guardedFetch(address, { ...options, maxBytes, timeoutMs: FETCH_TIMEOUT_MS, headers: PAGE_HEADERS });
    if (result.status < 200 || result.status >= 300) {
      result.body.resume();
      return null;
    }
    if (!onOwnNames(address, result.url.href, domain)) {
      result.body.resume();
      return null;
    }
    const type = result.headers["content-type"]?.split(";")[0]!.trim().toLowerCase() ?? "";
    if (!KEEPABLE_TYPES.has(type)) {
      result.body.resume();
      return null;
    }
    const bytes = await readBounded(result.body, maxBytes);
    if (!bytes || bytes.length === 0) return null;
    return { type, bytes };
  } catch {
    return null;
  }
}

/** The icon a domain's home page names: the first <link rel="icon"...> (or
 * apple-touch-icon) that resolves to an address of the same domain. */
async function namedIcon(domain: string, options: FetchOptions): Promise<SiteIcon | null> {
  let html: string;
  try {
    const home = `https://${domain}/`;
    // no size refusal for the page: only its first bytes are read below.
    const result = await guardedFetch(home, { ...options, maxBytes: Number.MAX_SAFE_INTEGER, timeoutMs: FETCH_TIMEOUT_MS, headers: PAGE_HEADERS });
    if (result.status < 200 || result.status >= 300 || !onOwnNames(home, result.url.href, domain)) {
      result.body.resume();
      return null;
    }
    const type = result.headers["content-type"]?.split(";")[0]!.trim().toLowerCase() ?? "";
    if (type && type !== "text/html" && type !== "application/xhtml+xml") {
      result.body.resume();
      return null;
    }
    html = (await readPrefix(result.body, PAGE_HEAD_BYTES)).toString("utf8").slice(0, 200_000);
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
      const icon = await readIcon(address.href, domain, options);
      if (icon) return icon;
    }
  }
  return null;
}

/** Keeps one domain's mark, evicting the oldest until the entry cap and the
 * byte budget both hold (never clearing everything: a member thrashing the
 * route costs the oldest marks, not all of them, #10491). */
function keepMark(clean: string, icon: SiteIcon | null, now: number): void {
  const old = kept.get(clean);
  if (old) keptBytes -= old.bytes;
  kept.delete(clean);
  const entry: Kept = { at: now, icon, bytes: icon ? icon.bytes.length : 0 };
  kept.set(clean, entry);
  keptBytes += entry.bytes;
  while (kept.size > MAX_DOMAINS || keptBytes > KEEP_BUDGET_BYTES) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    keptBytes -= kept.get(oldest)!.bytes;
    kept.delete(oldest);
  }
}

/** The mark of one domain: /favicon.ico when the site has a readable one,
 * else the icon its home page names, else null. Kept for a day. */
export async function siteIcon(domain: string, options: FetchOptions & { now?: number } = {}): Promise<SiteIcon | null> {
  const clean = pluginIconDomain(domain);
  if (!clean) return null;
  const now = options.now ?? Date.now();
  const held = kept.get(clean);
  if (held && now - held.at < (held.icon ? KEEP_MS : KEEP_MISS_MS)) return held.icon;
  const icon = (await readIcon(`https://${clean}/favicon.ico`, clean, options)) ?? (await namedIcon(clean, options));
  keepMark(clean, icon, now);
  return icon;
}
