// An address a plugin marketplace's manifest gives (a plugin's site, its
// icon, the place a version's action opens): read once, the same way on the
// server and in shared code (shared/plugin-action.ts). Moved here from
// server/plugins/plugin-sources.ts, which still exports it. Pure.

/** The longest address a manifest may give. */
export const MANIFEST_URL_MAX = 500;

/** An http(s) address from a manifest, or nothing (no other scheme, no
 * credentials in it, bounded). `secure`: https only (an image the app loads). */
export function manifestUrl(value: unknown, secure = false): string | undefined {
  if (typeof value !== "string" || value.length > MANIFEST_URL_MAX) return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && (secure || url.protocol !== "http:")) return undefined;
    if (url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
