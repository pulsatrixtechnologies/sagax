// Who a fact of a record may be shown to in a turn.
//
// A fact of a record carries the mark its grammar writes: `readers person`,
// `readers group:<id>` or `readers room:<id>` between the source word and
// the fact. The server writes it where the fact is learned (factStamp): a
// direct conversation is its person's own, a room is that room.
//
// A record is read more strictly than a bot's own notes
// (server/memory/memory-audience.ts), on two points:
// - A fact with no mark is its person's own. A record sits in one person's
//   folder, filled by that person, by the copy of their own stores and by
//   their bots in their conversations: nothing on such a line proves it was
//   said in a room, so no room shows it. The person still reads every fact
//   of their records in their own conversation, so nothing is lost for them.
// - A place is matched by its id. A room with no id, or a mark with none,
//   matches nothing.
// A group or room's fact stays there and with its person, and does not
// cross to another room.
import { cleanReaderId, memoryMayShow, memoryReadersOf, readersToken, type MemoryDestination, type MemoryReaders } from "../memory/memory-audience.ts";
import type { RecordFact } from "./record-format.ts";

const OWN: MemoryReaders = { kind: "person" };

/** Where a fact is read: the `readers` mark of its line, as the record
 * grammar parses it (server/person-memory/record-format.ts). */
export function factReaders(fact: Pick<RecordFact, "readers">): MemoryReaders | null {
  const readers = fact.readers?.trim();
  return readers ? memoryReadersOf(` · readers ${readers} · `) : null;
}

/** The place a fact may be shown: null in a 1:1 of the person themself. */
export function turnDestination(audience: MemoryDestination | undefined): Exclude<MemoryDestination, { kind: "person" }> | null {
  return audience && audience.kind !== "person" ? audience : null;
}

/** The mark a fact learned in this place is written with: `person` in the
 * person's own conversation, `room:<id>` or `group:<id>` there. A place
 * whose id cannot be written as it is becomes the person's, so the fact
 * cannot leave by accident or land under another place's id. */
export function factStamp(place: MemoryDestination | undefined): string {
  const where = turnDestination(place);
  if (!where || where.kind === "public" || !where.id || cleanReaderId(where.id) !== where.id) return "person";
  return readersToken({ kind: where.kind, id: where.id }).slice("readers ".length);
}

/** Whether this fact may be shown in this place. The person's own turn sees
 * every fact; a room or a group sees only the facts marked for it. */
export function factMayShow(fact: Pick<RecordFact, "readers">, destination: MemoryDestination | undefined): boolean {
  const where = turnDestination(destination);
  if (!where) return true;
  const readers = factReaders(fact) ?? OWN;
  if (readers.kind === "person" || where.kind === "public") return false;
  if (!readers.id || readers.id !== where.id) return false;
  return memoryMayShow(readers, where);
}
