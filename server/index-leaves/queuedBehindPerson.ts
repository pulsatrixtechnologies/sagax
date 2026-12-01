// @ts-nocheck
/** queuedBehindPerson (#1388). Pure move from server/index.ts. */
import { threadOwner as privateThreadOwner } from "../threads/thread-privacy.ts";
export type Host = Record<string, any>;

type Place = { groupId?: string; threadId: string; botId: string };

/** Whether a place (another room, or the thread a card waits in) may be named in what a queued request writes into its
 * source conversation: the receipt there, and the status line its requesting bot is given and may repeat. The rule:
 * every person who reads that conversation, now or later, reads the place too; in doubt, it is not named.
 *
 * Only one source has a reader known for good: a private thread on an organization server. Its person is the one
 * recorded on it, or, when none is recorded, the bot's owner (main's fallback: the first thread of a bot, a webhook,
 * a peer pair). That person alone reads it (not a shared bot's owner's when a member owns the thread, an admin's or a
 * manager's) and no one joins it, so the place is named when that person reads it now, as the place's own route would
 * open it, and the route from the requesting turn still admits it (roomHandoffProblem). Every other source can gain a
 * reader later that nothing proves: a room (its owner adds a person, a listed team or section grows, a member marked
 * out comes back; on an organization server main already kept every private thread out of a room), and any
 * conversation on a solo server (a grant, or a room that holds the bot, opens every thread of that bot).
 *
 * One exception, the owner's (D-20261130-027): a solo server whose one person is its operator names the place as
 * main did, from a bot's own thread and from a room (no one else reads either), while the route still admits it. From
 * the moment a second person exists on the server, signed out or marked out included, nothing is named. An erased
 * record never signs in again and does not count. Accepted risk: a person added later may read, in the history of a
 * bot opened to them, a place named while the operator was alone. One guard for every place a queued line names: the
 * card a teammate waits on (below) and the room a queued room hand-off waits on (server/host/room-queued-reason.ts,
 * upstream #7810); the cases are tabled in server/waits/queued-behind-person.test.ts. */
export function sourceSees(host: Host, node: { parentId?: string }, place: Place): boolean {
  const parent = node.parentId ? host.coordinator.node(node.parentId) : undefined;
  const from = parent ? host.store.bot(parent.botId) : undefined;
  if (!parent || !from) return false;
  if (!host.privateThreads()) return operatorAlone(host) && !host.roomHandoffProblem(place, parent);
  if (parent.groupId || host.store.groupByThread(parent.threadId)) return false;
  if (host.roomHandoffProblem(place, parent)) return false;
  // Recorded person, else the bot's owner (main's fallback for a thread with none of its own).
  const person = privateThreadOwner(host.store.taskByThread(from.id, parent.threadId), host.effectiveBotOwner(from));
  return Boolean(person && personReads(host, place, person));
}

/** Whether the server's people (its principals) are its operator alone: anyone else on record counts, whether signed
 * out, marked out or turned off, since they may read again. An erased record can never sign in again and does not. */
function operatorAlone(host: Host): boolean {
  const people = host.principals.list().filter((person: { erasedAt?: unknown }) => person.erasedAt === undefined);
  return people.length === 1 && people[0].local === true;
}

/** Whether this person reads that place as its own route would open it: a room by its people, teams and section
 * (groupVisible); a bot's thread by who sees that bot (subjectSeesChannel), then, where threads are private, by
 * whose thread it is (botThreadReadable). */
function personReads(host: Host, place: Place, person: string): boolean {
  if (place.groupId) {
    const room = host.store.group(place.groupId);
    return Boolean(room && host.groupVisible(room, person));
  }
  const bot = host.store.bot(place.botId);
  return Boolean(bot && host.subjectSeesChannel({ kind: "thread", id: place.threadId }, person)
    && host.botThreadReadable(bot, place.threadId, person, "thread.read"));
}

export function createQueuedBehindPerson(getHost: () => Host): any {
/** The card that keeps queued work from starting: its teammate has no free
 * slot, and one of the threads holding one waits on the person. Only the
 * person frees that slot; every other wait frees itself. */
function queuedBehindPerson(node: HandoffView): { threadId?: string; kind: "approval" | "question" | "review"; title?: string } | undefined {
  const host = getHost();

  if (node.groupId || node.status !== "queued" || host.threadBusy(node.botId, node.threadId) || !host.botAtThreadCapacity(node.botId)) return undefined;
  const parent = node.parentId ? host.coordinator.node(node.parentId) : undefined;
  const from = parent ? host.store.bot(parent.botId) : undefined;
  const bot = host.store.bot(node.botId);
  if (!parent || !from || !bot || host.roomHandoffProblem(node, parent)) return undefined;
  for (const task of host.store.tasks(node.botId)) {
    if (task.threadId === node.threadId || task.activity !== "waiting-on-you") continue;
    const card = host.openPersonCard(task.threadId);
    if (!card) continue;
    // A private card's title and link: only for who may see that thread (sourceSees).
    const visible = sourceSees(host, node, { botId: bot.id, threadId: task.threadId });
    return visible ? { threadId: task.threadId, kind: card.kind, title: task.title } : { kind: card.kind };
  }
  return undefined;

}
  return queuedBehindPerson;
}
