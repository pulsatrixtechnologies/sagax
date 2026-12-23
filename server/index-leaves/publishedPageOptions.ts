// @ts-nocheck
/** publishedPageOptions (#1388). Pure move from server/index.ts. */
import { readerAssetsFrom } from "../routes/published-pages.ts";
import { createPublishedPagePreviewSessions } from "./publishedPageViewer.ts";
import { OIDC_START_PATH } from "../auth/oidc-login.ts";
export type Host = Record<string, any>;

export function createPublishedPageOptions(getHost: () => Host): any {
const previewSessions = createPublishedPagePreviewSessions(getHost);
function publishedPageOptions() {
  const host = getHost();
  const { personDisplayName } = host;

  return {
    pages: host.publishedPages,
    viewer: host.publishedPageViewer,
    previewSessions,
    captureThumbnail: (html, view) => host.widgetRenderer.captureDocument(html, view),
    names: (page) => {
      const botName = host.store.bot(page.botId)?.name?.trim() || "un bot";
      const person = page.ownerId ? host.principals.byId(page.ownerId) : null;
      const personName = (person ? personDisplayName(person) : host.cfg.profile?.name?.trim()) || "Sagax";
      return { botName, personName };
    },
    ownerActive: host.pageOwnerActive,
    viewerActive: (viewer) => {
      if (host.IDENTITY.kind !== "perspicax" || !viewer?.principalId) return true;
      const person = host.principals.byId(viewer.principalId);
      return Boolean(person && person.kind === "human" && person.disabledAt === undefined && !person.consoleDisabled);
    },
    // a page shared with a team reads for that team's people (Share)
    teamsOf: (principalId) => host.IDENTITY.kind === "perspicax" ? (host.principals.byId(principalId)?.teams ?? []).map((team) => team.id) : [],
    // #3128: a page shared in its bot's Library reads for whoever uses the bot
    mayUseBot: (principalId, botId) => {
      if (host.IDENTITY.kind !== "perspicax") return false;
      const bot = host.store.bot(botId);
      const viewer = host.authzViewerFromId(principalId);
      return Boolean(bot && viewer && host.canOnBot(viewer, "bot.use", host.botFacts(bot)));
    },
    // the reader's bar around a reading link: this server's built script
    readerAssets: () => readerAssetsFrom(host.STATIC_DIR),
    // its byline draws the publishing bot's mascot (2026-10-29)
    bot: (page) => {
      const bot = host.store.bot(page.botId);
      return bot ? { color: bot.color, ...(bot.mascotLook ? { look: bot.mascotLook } : {}) } : null;
    },
    // #1486: a reader who is not signed in signs in and lands back on the link
    signInPath: (viewPath) => host.IDENTITY.kind === "perspicax" ? `${OIDC_START_PATH}?client=web&return=${encodeURIComponent(viewPath)}` : undefined,
    personName: (principalId) => {
      const person = host.principals.byId(principalId);
      return person ? personDisplayName(person) : "";
    },
    // a reader not signed in changed a page's shared state (2026-10-29)
    stateChanged: (pageId) => host.pageLive.stateChanged(pageId),
    // a page that refreshes itself: its last data as stored, for its frame (D-20261210-033)
    sourceData: (page) => host.artifactStore.get(page.id)?.data ?? null,
    // its reading link follows it live, on that page's own stream (D-20261211-002)
    linkLive: (pageId, res) => host.pageLive.joinLink(pageId, res),
    pagesHost: host.PAGES_ORIGIN?.host ?? null,
    commonDomain: host.publishedPages.commonDomain(),
    staticDir: host.STATIC_DIR,
    appOrigin: (() => {
      try {
        const known = (host.IDENTITY.kind === "perspicax" ? host.IDENTITY.publicOrigin : null) ?? host.publicUrl();
        return known ? new URL(known) : null;
      } catch {
        return null;
      }
    })(),
    separate: host.pagesSeparation()
  };

}
  return publishedPageOptions;
}
