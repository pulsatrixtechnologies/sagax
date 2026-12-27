// @ts-nocheck
/** attachmentSeenBy (#1388). Pure move from server/index.ts.
 *
 * Who reads a stored file on an organization server: its uploader, and
 * everyone who sees an object that uses it, exactly as wide as that object:
 *   - a conversation that uses it (a message or a room's thread);
 *   - a bot whose picture it is: the people who see that bot (its owner and
 *     those it is shared with), the members of a room it is in, and the
 *     organization when the bot is published to its catalogue;
 *   - a group's own picture: whoever sees that group (M-20261207-033);
 *   - a person's card image (their banner, their animated avatar while
 *     their switch is on): every member while the card is public, its
 *     person always (my profile v2, M-20261207-034, D-20261207-033);
 *   - the new-bot template's picture: every member, who opens New bot on it;
 *   - a routine's attached file: whoever sees that routine whole.
 * Nobody else, an administrator included: a file no such object uses is
 * its uploader's only. */
import { basename } from "node:path";

import { groupPictureUse } from "../groups/group-picture.ts";
import { listedRoutineWhere } from "../routines/routine-lookup.ts";

export type Host = Record<string, any>;

/** A routine or a calendar call that lists the file. */
const attaches = (record, name: string): boolean =>
  record.attachments?.some((file) => typeof file?.path === "string" && basename(file.path) === name) === true;

/** Whether an object of the list above, whoever sees it, uses a stored file:
 * what account deletion keeps. `leaving` is the person being deleted and
 * their bots, whose own card, routines and calendar calls go too and hold
 * nothing. */
export function attachmentInUse(host: Host, name: string, leaving?: { person: string; botIds: ReadonlySet<string> }): boolean {
  // a list that could not be read may name it
  if (host.store.botsUnreadable || host.store.groupsUnreadable || host.routines?.unreadable || host.calendarCalls?.unreadable) return true;
  const url = `/api/attachments/${name}`;
  return host.store.bots.some((bot) => bot.avatarUrl === url || bot.bannerUrl === url)
    || groupPictureUse(host.store.groups, url, () => true).referenced
    || host.cfg?.newBotDefaults?.profile?.avatarUrl === url
    || host.achievementStore?.cardImageUsed(url, leaving?.person) === true
    || (host.routines && listedRoutineWhere(host.routines, (routine) => !leaving?.botIds.has(routine.botId) && attaches(routine, name)) !== undefined)
    || host.calendarCalls?.list().some((call) => !call.botIds.every((botId) => leaving?.botIds.has(botId)) && attaches(call, name)) === true
    || host.threadsReferencing(name).length > 0;
}

export function createAttachmentSeenBy(getHost: () => Host): any {
function attachmentSeenBy(name: string, viewerId: string, includeThreads = true) {
  const host = getHost();

  const url = `/api/attachments/${name}`;
  // the person who uploaded the bytes always reads them
  if (host.attachmentUploaders.uploadedBy(name, viewerId)) return true;
  // a bot's picture: whoever sees that bot
  for (const bot of host.store.bots) {
    if (bot.avatarUrl !== url) continue;
    if (host.listedBotVisible(bot, viewerId)) return true;
    if (bot.catalog?.published && !bot.archived && !bot.archivedAt) return true;
    if (host.store.groups.some((group) => group.memberIds?.includes(bot.id) && host.groupVisible(group, viewerId))) return true;
  }
  // a group's own picture: whoever sees that group
  if (groupPictureUse(host.store.groups, url, (group) => host.groupVisible(group, viewerId)).seen) return true;
  // a person's card image: whoever the public card is shown to
  if (host.achievementStore?.cardImageSeen(url, viewerId)) return true;
  // the new-bot template's picture: every member opens New bot on it
  if (host.cfg?.newBotDefaults?.profile?.avatarUrl === url) return true;
  // a routine's attached file: whoever sees the routine with its attachments
  for (const routine of host.routines?.listRoutines() ?? []) {
    if (attaches(routine, name) && host.routineSeenBy(routine, viewerId)) return true;
  }
  if (!includeThreads) return false;
  for (const threadId of host.threadsUsingAttachment(name)) {
    const group = host.store.groupByThread(threadId);
    if (group) {
      if (host.groupVisible(group, viewerId)) return true;
      continue;
    }
    const bot = host.store.botByThread(threadId);
    if (!bot) continue;
    if (host.listedBotVisible(bot, viewerId) && host.botThreadReadable(bot, threadId, viewerId, "thread.attachments")) return true;
  }
  // a file no object of theirs uses, one no object uses yet included, is
  // never open: only its uploader reads it (above)
  return false;

}
  return attachmentSeenBy;
}
