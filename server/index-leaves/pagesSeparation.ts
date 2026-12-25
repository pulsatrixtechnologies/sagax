// @ts-nocheck
/** pagesSeparation (#1388). Pure move from server/index.ts. */
import { commonDomainFromEnv } from "../pages/page-common-domain.ts";

/** The page store told which common domain link-shared pages are read on (#6380). */
export function withCommonDomain<T extends { commonDomain: () => string | null }>(pages: T, separation: () => { pagesOrigin: URL } | null): T {
  pages.commonDomain = commonDomainFromEnv(process.env, separation);
  return pages;
}
export type Host = Record<string, any>;

export function createPagesSeparation(getHost: () => Host): any {
function pagesSeparation(): { pagesOrigin: URL; appOrigin: URL } | null {
  const host = getHost();

  if (!host.PAGES_ORIGIN) return null;
  try {
    const app = new URL((host.IDENTITY.kind === "perspicax" ? host.IDENTITY.publicOrigin : null) ?? host.publicUrl() ?? "");
    return app.host.toLowerCase() === host.PAGES_ORIGIN.host.toLowerCase() ? null : { pagesOrigin: host.PAGES_ORIGIN, appOrigin: app };
  } catch {
    return null;
  }

}
  return pagesSeparation;
}
