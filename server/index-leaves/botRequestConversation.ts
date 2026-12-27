/** Where a bot's send_prompt goes in the bot it asks (server/agent-api.ts, conversation). An ordinary request goes to
 * the one conversation of the person the work is for (#1170), or to the one it names. A confined turn's goes to a
 * conversation of its own, opened confined: written among the ordinary ones, it would confine every request that comes
 * after it, whoever sends it, until the person writes there. One per source and sender for the same
 * person; the person sees it among the threads bots opened, and its cards in their chat, like any other. */
import type { AgentCaller } from "../agent-api.ts";
export type Host = Record<string, any>;

export function createBotRequestConversation(getHost: () => Host) {
  /** `named`: the conversation the request asks to go on in, one the caller may use (AgentApiDeps.threads). Null: it
   * could not be opened. */
  function botRequestConversation(caller: AgentCaller, from: any, target: any, named?: string): string | null {
    const host = getHost();
    const setOff = host.botmailConfined.setOff({ confined: caller.confined });
    const person: string | undefined = host.openedThreadOwner(from, caller.sourceThreadId, target);
    if (!setOff.confined) {
      // the person has no conversation with this bot yet: their first one
      return named ?? host.conversationThreadFor(target, person)
        ?? host.store.createTask(target.id, undefined, false, undefined, undefined, undefined, person)?.threadId ?? null;
    }
    const source = setOff.confined === true ? host.botmailConfined.openingSource({ threadId: caller.sourceThreadId }) : undefined;
    const own = (host.store.tasks(target.id) as any[]).find((task) => task.openedBy?.botId === from.id && task.openedBy.confined === setOff.confined
      && (setOff.confined !== true || (source && task.openedBy.source === source))
      && task.ownerPrincipalId === person && !task.closedBy && !task.confidential && (task.archivedAt === undefined || task.autoArchived));
    if (own) {
      host.store.restoreAutoArchived(target.id, own.threadId);
      return own.threadId;
    }
    return host.store.createTask(target.id, undefined, false, undefined, { botId: from.id, name: from.name, at: Date.now(), ...setOff, source }, undefined, person)?.threadId ?? null;
  }
  return botRequestConversation;
}
