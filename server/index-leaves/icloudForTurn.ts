/** Whose turn may read its person's own iCloud calendars, and where what it
 * read may go (#9806). One rule for the prompt, discovery, the approved call
 * and the results a hand-off returns. */
import { icloudAccount } from "../connectors/hosts/icloud-host.ts";
import type { ConnectorAccount } from "../connectors/types.ts";
import type { HandoffView } from "../runtime/coordinator-types.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import type { Message } from "../store.ts";

type Host = Record<string, any>;
export type Place = Pick<HandoffView, "threadId" | "botId">;

/** Said in place of a result; it names neither the person nor the calendar. */
export const PERSONAL_RESULT_WITHHELD = "This work used personal information that cannot be shared in a room with other people";

export const ENDED = new Set(["completed", "failed", "cancelled"]);

/** When each conversation last read a calendar in this process. A bot's own
 * thread also keeps it in its connectors record; a room's has no record. */
const reads = new Map<string, number>();

/** The room a conversation writes in: itself, or the one its routine posts to. */
export function roomsOf(host: Host, { threadId, botId }: Place): string[] {
  if (host.store.groupByThread?.(threadId)) return [threadId];
  const room = host.routineRunRoom?.(threadId, botId);
  return room ? [room] : [];
}

/** Whether someone other than this person reads that room now, read-only
 * viewers and section or team grants included. A room that is gone counts. */
export function othersRead(host: Host, person: string, roomThreadId: string): boolean {
  const room = host.store.groupByThread(roomThreadId);
  return !room || room.peopleDm || host.principals.list().some((viewer: { id: string }) =>
    !host.samePerson(person, viewer.id) && host.groupVisible(room, viewer.id));
}

/** A piece of work, then every hand-off above it up to the turn it started
 * in. Undefined: it has no end that can be read. */
export function climb(host: Host, from: HandoffView): HandoffView[] | undefined {
  const hops: HandoffView[] = [];
  let node: HandoffView | undefined = from;
  for (let steps = 0; node; steps++) {
    if (steps >= 32) return undefined;
    hops.push(node);
    if (node.id === node.rootId) break;
    node = host.coordinator.node(node.parentId ?? node.rootId);
    if (!node) return undefined;
  }
  return hops;
}

/** The work under way in a conversation, then every hand-off above it up to
 * the turn it started in. Undefined: the lineage has no end that can be read. */
function lineage(host: Host, { threadId, botId }: Place): HandoffView[] | undefined {
  const hops: HandoffView[] = [];
  for (const live of host.coordinator?.inThread?.(botId, threadId) ?? []) {
    if (ENDED.has(live.status)) continue;
    const above = climb(host, live);
    if (!above) return undefined;
    hops.push(...above);
  }
  return hops;
}

/** Every room the work of a conversation came through, its own included. */
function roomsBehind(host: Host, place: Place): string[] | undefined {
  const hops = lineage(host, place);
  return hops && [...new Set([place, ...hops].flatMap((hop) => roomsOf(host, hop)))];
}

/** A personal server's room line names nobody, so its turn speaks as the
 * operator, as automation's does. The line that asked tells them apart. */
function ownRoomRequest(host: Host, place: Place): boolean {
  if (host.IDENTITY.kind === "perspicax" || host.isUnattended(place.botId, place.threadId)
    || host.routineTriggerOf(place.threadId)) return false;
  const speaker = host.turnSpeakers.get(place.threadId);
  const operator = speaker?.origin === "operator";
  if (!operator && !(speaker?.origin === "peer" && !speaker.routineTrigger)) return false;
  const root = lineage(host, place)?.at(-1);
  const at = root?.threadId ?? place.threadId;
  const asked = root?.askedIn ?? (at === place.threadId ? host.roomTurnWork.get(at)?.askedIn : undefined);
  if (!asked || !host.store.groupByThread(at)) return false;
  const line: Message | undefined = host.store.messageById(at, asked);
  return line?.role === "user" && line.provenance === "person" && !line.peerAsk && !line.aiClient && !line.unproven
    && (!line.sender?.id || host.samePerson(line.sender.id, host.localPrincipalId()));
}

export function createIcloudForTurn(getHost: () => Host) {
  return function icloudForTurn(person: string, botId: string, threadId: string, active: () => boolean): ConnectorAccount[] {
    const host = getHost();
    if (!host.personConnections) return [];
    return icloudAccount(person, host.personConnections, () => {
      if (!active() || host.cloudGuestDriven(threadId) || host.botmailConfined.withheld(threadId)) return false;
      const place = { botId, threadId };
      const thread = host.connectorThread(botId, threadId);
      if (!thread || !host.samePerson(person, host.effectiveBotOwner(thread.bot))
        || (host.destinationTurnOrigin(thread.bot, threadId, person) !== "owner" && !ownRoomRequest(host, place))) return false;
      if (!host.samePerson(person, threadOwner(host.store.taskByThread(botId, threadId), person))) return false;
      // The answer goes back the way the work came: each room on that way
      // counts, not only the conversation that reads.
      const rooms = roomsBehind(host, place);
      if (!rooms || rooms.some((room) => othersRead(host, person, room))) return false;
      if (host.IDENTITY.kind !== "perspicax") return true;
      const principal = host.principals.byId(person);
      if (!principal?.subject || principal.disabledAt != null || principal.erasedAt != null) return false;
      const listed = host.perspicaxDirectory?.directory()?.people.find((entry: { sub: string }) => entry.sub === principal.subject.sub);
      return listed?.status === "active" && listed.kind !== "service" && listed.type !== "service";
    }, () => reads.set(threadId, Date.now()));
  };
}

/** Whether this work, or work it handed out, read a calendar. */
function readCalendar(host: Host, node: HandoffView, depth = 0): boolean {
  const rows = host.store.taskByThread(node.botId, node.threadId)?.connectors?.hub ?? [];
  const kept = rows.filter((row: { provider: string; calls: number; errors: number }) => row.provider === "icloud" && row.calls > row.errors)
    .map((row: { at: number }) => row.at);
  if (Math.max(reads.get(node.threadId) ?? 0, ...kept) >= node.createdAt) return true;
  // answered with the result of another tree's identical work
  const source = node.joins && node.status === "completed" ? host.coordinator?.node(node.joins) : undefined;
  if (source && depth < 32 && readCalendar(host, source, depth + 1)) return true;
  return depth < 32 && (host.coordinator?.children?.(node.id) ?? []).some((child: HandoffView) => readCalendar(host, child, depth + 1));
}

/** Why the result of a hand-off may not go back: it read a calendar, and
 * someone else joined the room it returns to since. */
export function personalResultProblem(host: Host, node: HandoffView, parent: HandoffView | undefined): string | undefined {
  if (!parent || parent.threadId === node.threadId) return undefined;
  const rooms = roomsOf(host, parent);
  if (!rooms.length || !readCalendar(host, node)) return undefined;
  const bot = host.store.bot(node.botId);
  const person = bot && host.effectiveBotOwner(bot);
  return !person || rooms.some((room) => othersRead(host, person, room)) ? PERSONAL_RESULT_WITHHELD : undefined;
}
