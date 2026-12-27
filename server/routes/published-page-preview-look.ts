// How the app asks for its own preview of a published page, read from the
// request's query. Out of server/routes/published-pages.ts so that file
// stays under its size pin.
import type { IncomingMessage } from "node:http";
import { decodeSkinTokens, skinRevision } from "../../src/lib/page-theme.ts";
import type { WidgetThemeTokens } from "../../src/lib/widget-kit.ts";
import { PAGE_SCROLL_MAX, type PageAppearance, type PageTheme } from "../../shared/published-pages.ts";

export function query(req: IncomingMessage, name: string): string {
  try {
    return new URL(req.url ?? "/", "http://x").searchParams.get(name) ?? "";
  } catch {
    return "";
  }
}

/** How the app draws its own preview (2026-10-28), from the wrapper's query:
 * `bare=1` no banner (inside the app, which names the page itself),
 * `theme=light|dark` the app's theme, `skin=<tokens>` the person's skin
 * tokens with it (src/lib/page-theme.ts encodeSkinTokens: known names and
 * safe values only) and the `revision` of the look they belong to, whose
 * other tokens this server has (PublishedPages.skin), `y=<n>` keep the place (the frame runs the small script
 * that scrolls there and reports the place back). The page's person only: a
 * reading link never takes them. */
export interface PreviewLook { bare?: boolean; theme?: PageTheme; skin?: WidgetThemeTokens; revision?: string; keep?: number; appearance?: PageAppearance }
export function previewLook(req: IncomingMessage): PreviewLook {
  const theme = query(req, "theme");
  const skin = theme === "light" || theme === "dark" ? decodeSkinTokens(query(req, "skin")) : undefined;
  const revision = skin ? skinRevision(query(req, "skin")) : undefined;
  const y = query(req, "y");
  const keep = /^\d{1,8}$/.test(y) ? Number(y) : undefined;
  const appearance = query(req, "appearance");
  return {
    ...(query(req, "bare") === "1" ? { bare: true } : {}),
    ...(theme === "light" || theme === "dark" ? { theme } : {}),
    ...(skin ? { skin } : {}),
    ...(revision ? { revision } : {}),
    ...(keep !== undefined && keep <= PAGE_SCROLL_MAX ? { keep } : {}),
    ...(appearance === "application" || appearance === "own" ? { appearance } : {}),
  };
}
