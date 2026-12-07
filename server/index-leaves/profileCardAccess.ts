// @ts-nocheck
/** profileCardAccess (my profile v2, lot 2): what a person's card may name
 * (server/achievements/profile-card.ts ProfileCardAccess), read from the
 * server's own records with the rules every other surface uses:
 *   - a featured bot is the person's own (its owner), never a temporary
 *     helper; a colleague gets it only when they see that bot in their list
 *     (listedBotVisible: owner, grants, sections, rooms);
 *   - a featured app is a published, unexpired page of the person; a
 *     colleague gets it only when the page reads for them (pageReadable:
 *     its sharing, invites, editors, the bot's Library);
 *   - an image is one the person already reads (serverImageReach). */
import { pageReadable } from "../routes/published-pages.ts";
import { serverImageReach } from "../attachments/readable-image.ts";
export type Host = Record<string, any>;

const same = (a: unknown, b: unknown) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

export function createProfileCardAccess(getHost: () => Host): any {
  const ownBot = (person: string, botId: string) => {
    const host = getHost();
    const bot = host.store.bot(botId);
    if (!bot || bot.temporary || bot.archived || bot.archivedAt) return null;
    return same(host.effectiveBotOwner(bot), person) ? bot : null;
  };
  const ownPage = (person: string, pageId: string) => {
    const host = getHost();
    const page = host.publishedPages?.get(pageId);
    if (!page || page.status !== "published" || (page.expiresAt !== null && page.expiresAt <= Date.now())) return null;
    // a page without a person is the one person's of a personal server
    if (page.ownerId === undefined ? host.IDENTITY.kind === "perspicax" : !same(page.ownerId, person)) return null;
    return page;
  };
  return {
    ownsBot: (person, botId) => Boolean(ownBot(person, botId)),
    seesBot: (viewer, owner, botId) => {
      const bot = ownBot(owner, botId);
      return Boolean(bot && (same(viewer, owner) || getHost().listedBotVisible(bot, viewer)));
    },
    ownsPage: (person, pageId) => Boolean(ownPage(person, pageId)),
    seesPage: (viewer, owner, pageId) => {
      const page = ownPage(owner, pageId);
      if (!page) return false;
      const host = getHost();
      if (host.IDENTITY.kind !== "perspicax") return true;
      const options = host.publishedPageOptions();
      return pageReadable(page, { principalId: viewer, computerOwner: false }, host.publishedPages.policy(), options.teamsOf, options.mayUseBot);
    },
    images: serverImageReach(getHost),
  };
}
