/** Who reads what a turn answers, and what of the bot's other conversations
 * may reach it. The answer of handed-off work goes back the way the work
 * came, so each conversation on that way counts, not only the one that runs.
 * One rule for the recent work block, recall, session_search and
 * session_read (privateRecallFilter.ts), the notes, a reused engine session
 * and the result of a hand-off. */
import type { MemoryDestination } from "../memory/memory-audience.ts";
import type { HandoffView } from "../runtime/coordinator-types.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { climb, ENDED, othersRead, PERSONAL_RESULT_WITHHELD, roomsOf, type Place } from "./icloudForTurn.ts";

type Host = Record<string, any>;
type Bot = { id: string; ownerUserId?: unknown };

const MAX_PLACES = 128;

const ownerOf = (host: Host, bot: Bot, threadId: string): string =>
  threadOwner(host.store.taskByThread?.(bot.id, threadId), host.effectiveBotOwner(bot));

/** Every conversation the answer of this one goes back through, itself
 * first. Undefined: the way has no end that can be read. */
export function answerPath(host: Host, from: Place): Place[] | undefined {
  const path = new Map<string, Place>();
  const asked = new Set<string>();
  const todo: Array<{ place: Place; work: boolean }> = [{ place: from, work: true }];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { place, work } = next;
    const key = `${place.botId}\n${place.threadId}`;
    const seen = path.has(key);
    path.set(key, place);
    if (path.size > MAX_PLACES) return undefined;
    const task = host.store.groupByThread?.(place.threadId) ? undefined : host.store.taskByThread?.(place.botId, place.threadId);
    if (!seen) {
      // opened by another conversation, maybe ahead of its first work
      const opener = task?.openedBy;
      if (opener?.threadId) todo.push({ place: { botId: opener.botId, threadId: opener.threadId }, work: false });
      // a part that answers the conversation it left
      for (const source of [task?.parallelOf?.threadId, host.relayParentThreads?.get?.(place.threadId)]) {
        if (source) todo.push({ place: { botId: place.botId, threadId: source }, work: true });
      }
    }
    if (!work || asked.has(key)) continue;
    asked.add(key);
    for (const node of host.coordinator?.inThread?.(place.botId, place.threadId) ?? []) {
      // a conversation a bot opened keeps its engine session from one piece
      // of work to the next: what ended there still counts
      if (ENDED.has(node.status) && !task?.openedBy) continue;
      for (let at: HandoffView | undefined = node, trees = 0; at; trees++) {
        const hops = climb(host, at);
        if (!hops || trees >= 32) return undefined;
        for (const hop of hops) todo.push({ place: { botId: hop.botId, threadId: hop.threadId }, work: false });
        // a room's turn that goes on for work asked elsewhere
        const under: string | undefined = hops.at(-1)!.askedUnder;
        at = under ? host.coordinator.node(under) : undefined;
        if (under && !at) return undefined;
      }
    }
  }
  return [...path.values()];
}

/** The people who read these rooms now. Undefined: one is gone or closed. */
function roomReaders(host: Host, rooms: Iterable<string>): string[] | undefined {
  const readers = new Set<string>();
  for (const threadId of rooms) {
    const room = host.store.groupByThread(threadId);
    if (!room || room.archivedAt) return undefined;
    for (const { id } of host.principals.list() as Array<{ id: string }>) if (host.groupVisible(room, id)) readers.add(id);
  }
  return [...readers];
}

/** Whether each of these people can open that conversation of the bot. */
function readableBy(host: Host, bot: Bot, readers: readonly string[]): (threadId: string) => boolean {
  const known = new Map<string, boolean>();
  return (threadId) => {
    let verdict = known.get(threadId);
    if (verdict === undefined) {
      const room = host.store.groupByThread(threadId);
      verdict = readers.every((id) => room ? host.groupVisible(room, id)
        : host.listedBotVisible(bot, id) && host.botThreadReadable(bot, threadId, id));
      known.set(threadId, verdict);
    }
    return verdict;
  };
}

/** Which of the bot's other conversations everyone else who reads this
 * turn's answer can open. Null: nobody but the turn's own person reads it. */
export function sharedRecallFilter(host: Host, bot: Bot, threadId: string): ((candidate: string) => boolean) | null {
  const path = answerPath(host, { botId: bot.id, threadId });
  if (!path) return (candidate) => candidate === threadId;
  const organization = host.privateThreads();
  const rooms = new Set(path.flatMap((place) => roomsOf(host, place)));
  // an organization's room turn already draws on that room alone
  if (organization) rooms.delete(threadId);
  const found = roomReaders(host, rooms);
  if (!found) return (candidate) => candidate === threadId;
  // a direct conversation is one person's on an organization server only
  if (organization) for (const place of path) {
    const other = host.store.groupByThread(place.threadId) ? undefined : host.store.bot(place.botId);
    if (other) found.push(ownerOf(host, other, place.threadId));
  }
  const person = ownerOf(host, bot, threadId);
  const readers = [...new Set(found)].filter((id) => !host.samePerson(id, person)
    && (organization || !host.samePerson(id, host.localPrincipalId())));
  if (!readers.length) return null;
  const readable = readableBy(host, bot, readers);
  return (candidate) => candidate === threadId || readable(candidate);
}

/** Where the bot's notes show during this turn: the room itself, the one
 * room other people read on the way back, or wider than one place.
 * Undefined: the person's own conversation. */
export function notesDestination(host: Host, bot: Bot, threadId: string): MemoryDestination | undefined {
  const own = host.store.groupByThread?.(threadId);
  const path = host.coordinator ? answerPath(host, { botId: bot.id, threadId }) : [];
  if (!path) return { kind: "public" };
  const person = host.effectiveBotOwner?.(bot);
  const ids = new Set<string>(own ? [own.id] : []);
  for (const room of new Set(path.flatMap((place) => roomsOf(host, place)))) {
    if (own && host.store.groupByThread(room)?.id === own.id) continue;
    if (othersRead(host, person, room)) ids.add(host.store.groupByThread(room)?.id ?? "");
  }
  if (!ids.size) return undefined;
  return ids.size === 1 && !ids.has("") ? { kind: "room", id: [...ids][0]! } : { kind: "public" };
}

/** Whether the daily log, which quotes every conversation, may answer a
 * search of this turn: not when other people of an organization read it. */
function dailyLogSearchable(host: Host, bot: Bot, threadId: string): boolean {
  if (!host.privateThreads()) return true;
  const own = host.store.groupByThread(threadId);
  if (own && othersRead(host, host.effectiveBotOwner(bot), threadId)) return false;
  return sharedRecallFilter(host, bot, threadId) === null;
}

/** Whether the engine session this conversation would go on with holds
 * words its readers of now cannot open: someone joined a room on the way
 * since, or the session is older than this rule. */
function carriesUnsharedWork(host: Host, bot: Bot, threadId: string): boolean {
  const task = host.store.groupByThread(threadId) ? undefined : host.store.taskByThread(bot.id, threadId);
  if (!task) return false;
  const carried: readonly string[] | undefined = task.carriedThreads;
  if (carried ? !carried.length : !Object.keys(task.resumeCursors ?? {}).length && !task.engineSessions?.length) return false;
  const allow = sharedRecallFilter(host, bot, threadId);
  return Boolean(allow && (!carried || carried.some((id) => !allow(id))));
}

/** The conversations the turns of this work were told of. Work that ended
 * before its conversation started a fresh session is judged on the earlier one. */
function carriedBy(host: Host, work: HandoffView): readonly string[] {
  const task = host.store.taskByThread(work.botId, work.threadId);
  const earlier: { until: number; threads: string[] } | undefined = task?.carriedEarlier;
  if (earlier && ENDED.has(work.status) && (work.lastProgressAt ?? work.createdAt) <= earlier.until) return earlier.threads;
  return task?.carriedThreads ?? [];
}

/** Why the result of a hand-off may not go back: its turns were told of a
 * conversation that someone who joined the room since cannot open. Work that
 * has not run has no result, and its turn starts a fresh session (freshStart). */
export function carriedResultProblem(host: Host, node: HandoffView, parent: Place | undefined): string | undefined {
  if (!parent || parent.threadId === node.threadId || !host.principals) return undefined;
  const rooms = roomsOf(host, parent);
  if (!rooms.length) return undefined;
  let readers: string[] | undefined;
  const unshared = (work: HandoffView, depth = 0): boolean => {
    if (work.status === "queued" && work.executions === 0) return false;
    // an identical request answered with the result of another tree's work
    const source = work.joins ? host.coordinator?.node(work.joins) : undefined;
    if (source && depth < 32 && unshared(source, depth + 1)) return true;
    const bot = host.store.bot(work.botId);
    const carried = carriedBy(host, work);
    if (bot && carried.length) {
      readers ??= roomReaders(host, rooms);
      if (!readers) return true;
      const others = readers.filter((id) => !host.samePerson(id, ownerOf(host, bot, work.threadId))
        && (host.privateThreads() || !host.samePerson(id, host.localPrincipalId())));
      const readable = readableBy(host, bot, others);
      if (others.length && carried.some((id) => !readable(id))) return true;
    }
    return depth < 32 && (host.coordinator?.children?.(work.id) ?? []).some((child: HandoffView) => unshared(child, depth + 1));
  };
  return unshared(node) ? PERSONAL_RESULT_WITHHELD : undefined;
}

/** Starts a fresh engine session when the one this conversation would go on
 * with holds words its readers of now cannot open. */
function freshStart(host: Host, bot: Bot, threadId: string): void {
  if (carriesUnsharedWork(host, bot, threadId)) host.forgetThreadEngineSessions(bot.id, threadId, "carried a conversation its readers cannot open");
}

/** The rule as the turn setup and the bot's own tools ask it. */
export function createTurnAudience(getHost: () => Host) {
  return {
    notes: (bot: Bot, threadId: string) => notesDestination(getHost(), bot, threadId),
    dailyLog: (bot: Bot, threadId: string) => dailyLogSearchable(getHost(), bot, threadId),
    carriesUnshared: (bot: Bot, threadId: string) => carriesUnsharedWork(getHost(), bot, threadId),
    freshStart: (bot: Bot, threadId: string) => freshStart(getHost(), bot, threadId),
    /** Why this conversation may not read the result of that piece of work. */
    withheld: (id: string, reader: Place): string | undefined => {
      const node = getHost().coordinator.node(id);
      return node && carriedResultProblem(getHost(), node, reader);
    },
  };
}
