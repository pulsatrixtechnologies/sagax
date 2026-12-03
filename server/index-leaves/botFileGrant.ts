/** May this request's person download a file one bot cited in one
 * conversation (a path in its reply, a file its tool wrote)?
 * D-20261130-003 gave each person the choice for their own bots' files;
 * D-20261202-010 set it on by default and kept the person a conversation
 * belongs to able to open what is cited in it.
 *
 * A solo server has one person: every file is theirs. On an organization server:
 * - a bot that is gone still grants what it cited to whoever reads the
 *   conversation, as before the choice existed: removing a bot must not break
 *   files it already shared in history (the persisted message is the author record);
 * - the person the conversation belongs to always opens what is cited in it,
 *   whatever the switch of the bot's owner (a shared bot's private thread);
 * - the bot's owner always opens them;
 * - anyone else follows the owner's own switch, on until the owner turns it off.
 *
 * The reader is actorPrincipalId: the operator at the server's own computer and
 * their paired phone are a person too, not "nobody". */
import type { RequestAuth } from "../auth/request-auth.ts";
import type { PersonSettingsStore } from "../people/person-settings.ts";

export type Host = Record<string, any>;

interface BotFileGrantHost {
  IDENTITY: { kind: string };
  store: { bot(id: string): { ownerUserId?: unknown } | null };
  personSettings: Pick<PersonSettingsStore, "canReadBotCitation">;
  effectiveBotOwner(bot: { ownerUserId?: unknown }): string;
  actorPrincipalId(auth: RequestAuth): string;
  /** The person a bot thread belongs to (its recorded owner, else the bot's), null for a room. */
  achievementThreadPerson(threadId: string): string | null;
}

export function createBotFileGrant(getHost: () => Host) {
  return function botFileGrant(botId: string | undefined, auth: RequestAuth, threadId?: string): boolean {
    const host = getHost() as BotFileGrantHost;
    if (host.IDENTITY.kind !== "perspicax") return true;
    if (!botId) return false;
    const bot = host.store.bot(botId);
    if (!bot) return true;
    const reader = host.actorPrincipalId(auth).trim().toLowerCase() || null;
    if (reader && threadId && host.achievementThreadPerson(threadId)?.trim().toLowerCase() === reader) return true;
    return host.personSettings.canReadBotCitation(host.effectiveBotOwner(bot), reader);
  };
}
