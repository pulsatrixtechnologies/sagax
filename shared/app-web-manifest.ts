// An app's own web manifest (#6606): what the browser installs an app as on
// the web. The product's manifest (public/manifest.webmanifest, id "/") is
// the app itself; an app installed this way is its own: its own id, its name,
// its window's address (src/lib/page-windows.ts), standalone, the app's
// icons. Read by a person who can open the app (GET /api/pages/:id/manifest,
// server/routes/app-manifest.ts) and linked from the app window's page.
export const APP_MANIFEST_ROUTE = /^\/api\/pages\/([\w-]+)\/manifest$/;

/** What the browser reads in an app's manifest (a web manifest's own fields). */
export interface AppWebManifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: "standalone";
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

/** The address of one app's window: the app itself, as the app's "Open in a
 * window" opens it (pageWindowPath, src/lib/page-windows.ts). The app's side
 * of the same shape as artifactWindowPath. Pure. */
export function appWindowPath(page: { id: string; botId: string }, origin: string): string {
  return new URL(`/artifact-window#${new URLSearchParams({ bot: page.botId, artifact: `page:${page.id}` }).toString()}`, origin).href;
}

/** The app's icons, as the product's manifest carries them. */
export const APP_MANIFEST_ICONS: AppWebManifest["icons"] = [
  { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
];

/** An app's manifest: its id, its name, its window's address. Pure. */
export function appManifestOf(page: { id: string; name: string }, windowPath: string): AppWebManifest {
  return {
    id: `/apps/${page.id}`,
    name: page.name,
    short_name: page.name,
    start_url: windowPath,
    scope: "/",
    display: "standalone",
    background_color: "#070707",
    theme_color: "#070707",
    icons: APP_MANIFEST_ICONS,
  };
}
