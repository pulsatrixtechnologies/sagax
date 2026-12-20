// An app's own web manifest on the web (#6606): the manifest a person who can
// open the app reads at GET /api/pages/:id/manifest, answered by the route of
// server/routes/published-pages.ts. The manifest itself is
// shared/app-web-manifest.ts; this starts on the app's own window address
// (appWindowPath), so an app installed on the web opens on its app.
import { appManifestOf, appWindowPath, type AppWebManifest } from "../../shared/app-web-manifest.ts";

export { APP_MANIFEST_ROUTE } from "../../shared/app-web-manifest.ts";

export { appWindowPath };

/** The manifest of one app for a request on `origin`. Pure. */
export function appManifestFor(page: { id: string; name: string; botId: string }, origin: string): AppWebManifest {
  return appManifestOf({ id: page.id, name: page.name }, appWindowPath(page, origin));
}
