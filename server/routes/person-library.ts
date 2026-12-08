// GET /api/people/:id/library (#2117): the Library tab of a person's panel,
// and My profile's own Library (lot 12, M-20261207-056).
// A colleague: the files the signed-in person and this person have together,
// every file of the rooms they both belong to (listed by name, the direct
// conversation between them included), from every conversation of those
// rooms. Only rooms the viewer reads (groupVisible) count, so person
// isolation holds: a room the viewer is not in, or one only the other person
// is in, never shows.
// The caller, asking for their own id: their own files. Their bots'
// conversations (the main thread and each task) and the rooms they belong
// to, including a direct conversation they are in. Never another person's
// bot, and never a room they are not listed in.
// Each file carries its conversation, so the panel downloads and previews it
// through that conversation's own file route.
import type { ThreadFile } from "../threads/thread-files.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { effectiveBotOwner } from "../bots/bot-owner.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface PersonLibraryRoom {
  id: string;
  name: string;
  threadId: string;
  humanIds?: string[];
  peopleDm?: boolean;
  dm?: boolean;
  archivedAt?: number;
  /** A bot's own conversations, synthesized beside the rooms. A colleague's read skips these. */
  ownBot?: boolean;
  /** Conversations of this entry beyond `threadId` (a bot's tasks). A store room leaves this empty. */
  threadIds?: readonly string[];
}

/** Enough of a bot to list the conversations its owner keeps files in. */
export interface PersonLibraryBot {
  id: string;
  name: string;
  threadId?: string;
  mainThreadId?: string;
  ownerUserId?: string;
  tasks?: readonly { threadId?: string }[];
}

export interface PersonLibraryFile extends ThreadFile {
  threadId: string;
  groupId: string;
  groupName: string;
}

export interface PersonLibraryRouteDeps<G extends PersonLibraryRoom> {
  /** The signed-in person's principal id; none for a caller without one. */
  viewerId(auth: RequestAuth): string | undefined;
  groups(): readonly G[];
  /** Whether this viewer reads the room (channel.read). */
  visible(group: G, viewerId: string): boolean;
  /** Every conversation of the room, its default one first. */
  threadsOf(group: G): readonly string[];
  /** One conversation's files, pins applied. */
  files(threadId: string, auth: RequestAuth): Promise<ThreadFile[]>;
}

const key = (id: string | undefined) => (id ?? "").trim().toLowerCase();

/** The rooms both people are listed in by name that the viewer reads. A caller's own id is not this list. */
export function roomsInCommon<G extends PersonLibraryRoom>(groups: readonly G[], viewerId: string, personId: string, visible: (group: G, viewerId: string) => boolean): G[] {
  const viewer = key(viewerId);
  const person = key(personId);
  if (!viewer || !person || viewer === person) return [];
  return groups.filter((group) => {
    if (group.archivedAt || group.dm || group.ownBot) return false;
    const humans = new Set((group.humanIds ?? []).map(key));
    return humans.has(viewer) && humans.has(person) && visible(group, viewerId);
  });
}

/** The caller's own library: rooms they are listed in and read, plus their bots' conversations. */
export function ownRooms<G extends PersonLibraryRoom>(groups: readonly G[], viewerId: string, visible: (group: G, viewerId: string) => boolean): G[] {
  const viewer = key(viewerId);
  if (!viewer) return [];
  return groups.filter((group) => {
    if (group.archivedAt) return false;
    const humans = (group.humanIds ?? []).map(key);
    if (!humans.includes(viewer)) return false;
    // A synthesized bot conversation is already limited to its owner. It is not a store room, so visibility does not apply.
    if (group.ownBot) return true;
    return visible(group, viewerId);
  });
}

function botThreadIds(bot: PersonLibraryBot): string[] {
  const ids = [bot.mainThreadId, bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)];
  return [...new Set(ids.map((id) => (id ?? "").trim()).filter(Boolean))];
}

/** Rooms plus one entry per bot, owned by the recorded owner or the local operator. The route keeps a colleague on the shared rooms. */
export function personLibraryGroups<G extends PersonLibraryRoom>(groups: readonly G[], bots: readonly PersonLibraryBot[], localOperatorId: string): Array<G | PersonLibraryRoom> {
  const owned: PersonLibraryRoom[] = [];
  for (const bot of bots) {
    const owner = key(effectiveBotOwner(bot, localOperatorId));
    const threads = botThreadIds(bot);
    if (!owner || !bot.id || threads.length === 0) continue;
    owned.push({
      id: bot.id,
      name: bot.name,
      threadId: threads[0]!,
      humanIds: [owner],
      dm: true,
      ownBot: true,
      threadIds: threads,
    });
  }
  return [...groups, ...owned];
}

export function createPersonLibraryRoutes<G extends PersonLibraryRoom>(deps: PersonLibraryRouteDeps<G>): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    const m = path.match(/^\/api\/people\/([\w-]{1,80})\/library$/);
    if (!m || method !== "GET") return PASS;
    const viewerId = deps.viewerId(auth);
    if (!viewerId) return json(res, 200, { files: [] });
    const personId = m[1]!;
    const rooms = key(viewerId) === key(personId)
      ? ownRooms(deps.groups(), viewerId, deps.visible)
      : roomsInCommon(deps.groups(), viewerId, personId, deps.visible);
    const out: PersonLibraryFile[] = [];
    const seen = new Set<string>();
    for (const room of rooms) {
      // A bot's tasks are on the entry. A store room's conversations come from threadsOf, and a bot id is not one of those rooms.
      const listed = room.ownBot ? [] : deps.threadsOf(room);
      const threads = [...new Set([room.threadId, ...(room.threadIds ?? []), ...listed])].filter(Boolean);
      for (const threadId of threads) {
        const files = await deps.files(threadId, auth).catch(() => [] as ThreadFile[]);
        for (const file of files) {
          const id = `${threadId}:${file.id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({ ...file, threadId, groupId: room.id, groupName: room.name });
        }
      }
    }
    out.sort((a, b) => b.at - a.at);
    return json(res, 200, { files: out });
  };
}
