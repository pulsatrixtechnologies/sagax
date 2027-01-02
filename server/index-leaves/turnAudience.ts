/** Who reads what a turn answers, and what of the bot's other conversations
 * may reach it. The answer of handed-off work goes back the way the work
 * came, so each conversation on that way counts, not only the one that runs.
 * One rule for the recent work block, recall, session_search and
 * session_read (privateRecallFilter.ts), the notes, a reused engine session
 * and the result of a hand-off. */
import type { MemoryDestination } from "../memory/memory-audience.ts";
import type { HandoffView } from "../runtime/coordinator-types.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { memorySourceText } from "../memory/memory-source.ts";
import { climb, ENDED, othersRead, PERSONAL_RESULT_WITHHELD, personalResultProblem, roomsOf, type Place } from "./icloudForTurn.ts";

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

/** Whether each of these people can open that conversation: the bot's, or a
 * teammate's whose result it was given. Nobody opens a deleted one. */
function readableBy(host: Host, bot: Bot, readers: readonly string[]): (threadId: string) => boolean {
  const known = new Map<string, boolean>();
  return (threadId) => {
    let verdict = known.get(threadId);
    if (verdict === undefined) {
      const room = host.store.groupByThread(threadId);
      const holder = room || host.store.taskByThread(bot.id, threadId) ? bot : host.store.botByThread(threadId);
      verdict = Boolean(holder) && readers.every((id) => room ? host.groupVisible(room, id)
        : host.listedBotVisible(holder, id) && host.botThreadReadable(holder, threadId, id));
      known.set(threadId, verdict);
    }
    return verdict;
  };
}

/** Which of the bot's other conversations everyone else who reads this
 * turn's answer can open. Null: nobody but the turn's own person reads it.
 * `ownRoom`: an organization's room turn counts the readers of that room too. */
export function sharedRecallFilter(host: Host, bot: Bot, threadId: string, ownRoom = false): ((candidate: string) => boolean) | null {
  const path = answerPath(host, { botId: bot.id, threadId });
  if (!path) return (candidate) => candidate === threadId;
  const organization = host.privateThreads();
  const rooms = new Set(path.flatMap((place) => roomsOf(host, place)));
  // an organization's room turn already draws on that room alone
  if (organization && !ownRoom) rooms.delete(threadId);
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
  if (!path) return { kind: "public", sources: [] };
  const person = host.effectiveBotOwner?.(bot);
  const ids = new Set<string>(own ? [own.id] : []);
  for (const room of new Set(path.flatMap((place) => roomsOf(host, place)))) {
    if (own && host.store.groupByThread(room)?.id === own.id) continue;
    if (othersRead(host, person, room)) ids.add(host.store.groupByThread(room)?.id ?? "");
  }
  if (!ids.size) return undefined;
  const sources = shownSources(host, bot, threadId);
  return { ...(ids.size === 1 && !ids.has("") ? { kind: "room" as const, id: [...ids][0]! } : { kind: "public" as const }), ...(sources ? { sources } : {}) };
}

/** How a note names each conversation everyone who reads this turn's answer
 * can open. Undefined: nobody but the bot's own person reads it. */
function shownSources(host: Host, bot: Bot & { tasks?: Array<{ threadId: string; title: string }> }, threadId: string): string[] | undefined {
  const allow = host.principals ? sharedRecallFilter(host, bot, threadId, true) : null;
  if (!allow) return undefined;
  const rooms = (host.store.groups ?? []).filter((room: { memberIds: string[]; threadId: string }) => room.memberIds.includes(bot.id) && allow(room.threadId));
  return [...new Set([
    ...rooms.map((room: { name: string; threadId: string }) => memorySourceText({ room, threadId: room.threadId })),
    ...(bot.tasks ?? []).filter((task) => allow(task.threadId)).map((task) => memorySourceText({ task, threadId: task.threadId })),
  ])].sort();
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
  const unknown = !task.carriedThreads && (Object.keys(task.resumeCursors ?? {}).length > 0 || Boolean(task.engineSessions?.length));
  const held = heldNow(task);
  if (!unknown && !held.length) return false;
  const allow = sharedRecallFilter(host, bot, threadId);
  return Boolean(allow && (unknown || held.some((id) => !allow(id))));
}

type Carrier = { carriedThreads?: readonly string[]; carriedEarlier?: { until: number; threads: readonly string[]; leftOut?: true } };

/** What a conversation draws on now: its session's own, and what its earlier
 * sessions drew on unless their words were left out of what it was given. */
function heldNow(task: Carrier | undefined): readonly string[] {
  const earlier = task?.carriedEarlier;
  return earlier && !earlier.leftOut ? [...task!.carriedThreads ?? [], ...earlier.threads] : task?.carriedThreads ?? [];
}

/** The conversations the turns of this work were told of. Work that ended
 * before its conversation started a fresh session is judged on the earlier one. */
function carriedBy(host: Host, work: HandoffView): readonly string[] {
  const task = host.store.taskByThread(work.botId, work.threadId);
  const earlier = (task as Carrier | undefined)?.carriedEarlier;
  if (earlier && ENDED.has(work.status) && (work.lastProgressAt ?? work.createdAt) <= earlier.until) return earlier.threads;
  return heldNow(task);
}

/** What this piece of work drew on, the work it handed out included. */
function drewOn(host: Host, work: HandoffView, found = new Set<string>(), depth = 0): Set<string> {
  for (const id of carriedBy(host, work)) found.add(id);
  if (depth >= 32) return found;
  const source = work.joins ? host.coordinator.node(work.joins) : undefined;
  for (const next of [...(source ? [source] : []), ...host.coordinator.children(work.id)]) drewOn(host, next, found, depth + 1);
  return found;
}

/** A teammate's result given to this conversation brought what it drew on:
 * kept with what the conversation itself was told of. What was given before
 * the earlier sessions ended is counted there, unless its work still runs. */
const counted = new WeakMap<object, Set<string>>();
function noteReceived(host: Host, bot: Bot, threadId: string): void {
  if (!host.coordinator) return;
  const done = counted.get(host.coordinator) ?? new Set<string>();
  counted.set(host.coordinator, done);
  const task = host.store.taskByThread(bot.id, threadId);
  // no record to add to: a room, or a session of before the record (withCarried)
  if (!task || (!task.carriedThreads && (Object.keys(task.resumeCursors ?? {}).length > 0 || task.engineSessions?.length))) return;
  const since = task?.carriedEarlier?.until ?? 0;
  const drew = new Set<string>();
  for (const node of host.coordinator.inThread?.(bot.id, threadId) ?? []) {
    // settled work whose results are in the record already is not read again
    const key = `${node.id}:${node.lastProgressAt ?? node.createdAt}`;
    if (done.has(key)) continue;
    const children = host.coordinator.children(node.id) as HandoffView[];
    if (task?.carriedThreads && ENDED.has(node.status) && children.every((child) => ENDED.has(child.status))) done.add(key);
    for (const child of children) {
      if (child.threadId === threadId || !ENDED.has(child.status)) continue;
      if (!ENDED.has(node.status) || (child.lastProgressAt ?? child.createdAt) > since) drewOn(host, child, drew);
    }
  }
  if (drew.size) host.store.noteCarriedThreads(bot.id, threadId, drew);
}

/** Until when the bot's own words in this conversation may hold some of
 * another one its readers of now cannot open. Undefined: none do. */
function withheldUntil(host: Host, bot: Bot, threadId: string): number | undefined {
  const earlier = (host.store.groupByThread(threadId) ? undefined : host.store.taskByThread(bot.id, threadId) as Carrier | undefined)?.carriedEarlier;
  if (!earlier?.threads.length) return undefined;
  const allow = sharedRecallFilter(host, bot, threadId);
  return allow && earlier.threads.some((id) => !allow(id)) ? earlier.until : undefined;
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
 * with holds words its readers of now cannot open, and says whether the
 * bot's own words of before are left out of what it is given again
 * (directContext.ts, latestCompaction.ts). */
function freshStart(host: Host, bot: Bot, threadId: string): void {
  noteReceived(host, bot, threadId);
  if (carriesUnsharedWork(host, bot, threadId)) {
    host.forgetThreadEngineSessions(bot.id, threadId, "carried a conversation its readers cannot open");
    noteReceived(host, bot, threadId);
  }
  const earlier = (host.store.taskByThread(bot.id, threadId) as Carrier | undefined)?.carriedEarlier;
  if (!earlier) return;
  const held = withheldUntil(host, bot, threadId) !== undefined;
  // nobody else reads any more: the session of now was never given those words
  if (earlier.leftOut && !held) host.forgetThreadEngineSessions(bot.id, threadId, "its earlier words may be given again");
  host.store.setEarlierLeftOut(bot.id, threadId, held);
}

/** Why a result delivered earlier is not given whole again in this place:
 * someone who reads it now cannot open what the work drew on. */
export function resultAgainProblem(host: Host, node: HandoffView, reader: Place): string | undefined {
  return personalResultProblem(host, node, { ...node, ...reader }) ?? carriedResultProblem(host, node, reader);
}

/** The rule as the turn setup and the bot's own tools ask it. */
export function createTurnAudience(getHost: () => Host) {
  return {
    notes: (bot: Bot, threadId: string) => notesDestination(getHost(), bot, threadId),
    dailyLog: (bot: Bot, threadId: string) => dailyLogSearchable(getHost(), bot, threadId),
    carriesUnshared: (bot: Bot, threadId: string) => carriesUnsharedWork(getHost(), bot, threadId),
    freshStart: (bot: Bot, threadId: string) => freshStart(getHost(), bot, threadId),
    /** Which titles of other conversations this turn may name; null: all. */
    titles: (bot: Bot, threadId: string) => sharedRecallFilter(getHost(), bot, threadId, true),
    withheldUntil: (bot: Bot, threadId: string) => withheldUntil(getHost(), bot, threadId),
    /** Why this conversation may not read the result of that piece of work. */
    withheld: (id: string, reader: Place): string | undefined => {
      const node = getHost().coordinator.node(id);
      return node && carriedResultProblem(getHost(), node, reader);
    },
  };
}
