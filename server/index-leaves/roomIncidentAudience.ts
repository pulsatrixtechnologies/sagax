import { isRoom } from "../rooms/room-ask-cards.ts";
import type { GroupRecord } from "../store.ts";
import type { Coordinator } from "../runtime/coordinator-types.ts";

// Each leaf names the host it is handed. Importing the type from
// reportIncident.ts, which imports this file, made an import cycle.
type Host = Record<string, any>;

export function roomReadable(host: Host, threadId: string, person: string, probing = false): boolean | "private" | undefined {
  // Free-text logs may name the room itself. Incident records always name a thread.
  const group = host.store.groupByThread(threadId) ?? (probing ? host.store.group(threadId) : undefined);
  if (group) return isRoom(group) ? host.groupVisible(group, person) : "private";
  // A deleted room also has no group. Only a known bot thread is private.
  if (host.store.botByThread(threadId)) return "private";
  // A word in free text may be ordinary prose. An explicit reference must resolve.
  return probing ? undefined : false;
}

// A known recipient losing access never widens the audience (D-20261212-007).
export function roomIncidentAudience(host: Host, group: GroupRecord, principal?: string): string[] {
  const person = principal?.trim().toLowerCase();
  const members: { id: string; disabledAt?: number; erasedAt?: number }[] = host.principals.list();
  return members
    .filter(entry => !entry.disabledAt && !entry.erasedAt && (!person || entry.id.trim().toLowerCase() === person)
      && host.groupVisible(group, entry.id))
    .map(entry => entry.id.trim().toLowerCase());
}

// A restarted turn may run under a new generation for an existing node.
// Only follow the running bot's tree, never the latest message in a busy room.
export function roomTurnNode(host: Host, threadId: string, botId: string) {
  const coordinator: Coordinator = host.coordinator;
  const generation = host.activeInternalGenerationByThread.get(threadId);
  const id = host.directCoordinationSettlers.get(generation)?.nodeId ?? generation;
  const current = id && coordinator.node(id);
  if (current && current.threadId === threadId && current.botId === botId) return current;
  return coordinator.runningIn?.(threadId).find(node => node.botId === botId);
}
