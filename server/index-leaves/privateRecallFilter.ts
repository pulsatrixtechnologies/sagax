// @ts-nocheck
/** privateRecallFilter (#1388). Pure move from server/index.ts. */
import { sharedRecallFilter } from "./turnAudience.ts";
export type Host = Record<string, any>;

export function createPrivateRecallFilter(getHost: () => Host): any {
/** What the turn's own person may have recalled here. */
function ownRecallFilter(host: Host, bot: BotRecord, threadId: string): ((candidate: string) => boolean) | null {
  const { privateThreadOwner } = host;

  // A confidential thread (server/threads/confidential-threads.ts) feeds no other
  // thread, on any server and for anyone, its owner included: only itself.
  const notConfidential = (candidate: string) => candidate === threadId || !host.store.isConfidentialThread(candidate);
  if (!host.privateThreads()) return (bot.tasks ?? []).some((task) => task.confidential === true) ? notConfidential : null;
  const room = host.store.groupByThread(threadId);
  if (room) return (candidate) => host.store.groupByThread(candidate)?.id === room.id;
  const botOwner = host.effectiveBotOwner(bot);
  const person = privateThreadOwner(host.store.taskByThread(bot.id, threadId), botOwner);
  const operator = person === host.localPrincipalId().trim().toLowerCase();
  return (candidate) => {
    if (!notConfidential(candidate)) return false;
    const group = host.store.groupByThread(candidate);
    if (group) return operator || host.groupVisible(group, person);
    if (host.store.botByThread(candidate)?.id !== bot.id) return false;
    return privateThreadOwner(host.store.taskByThread(bot.id, candidate), botOwner) === person;
  };

}
/** The person's own rule, narrowed to what everyone else who reads the
 * turn's answer can open (turnAudience.ts). */
function privateRecallFilter(bot: BotRecord, threadId: string): ((candidate: string) => boolean) | null {
  const host = getHost();
  const own = ownRecallFilter(host, bot, threadId);
  const shared = sharedRecallFilter(host, bot, threadId);
  return own && shared ? (candidate) => own(candidate) && shared(candidate) : own ?? shared;
}
  return privateRecallFilter;
}
