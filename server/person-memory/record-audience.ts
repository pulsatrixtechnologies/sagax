// Who a fact of a record may be shown to in a turn, with the place the same
// rule already follows for a bot's own notes (server/memory/memory-audience.ts).
//
// A fact of a record carries the same mark its grammar writes:
// `readers person`, `readers group:<id>` or `readers room:<id>` between the
// source word and the fact. A fact with no mark was written where everyone
// of the person's space could read it, so it stays. A person's own fact
// never enters a room; a group or room's fact stays there and with its
// person, and does not cross to another room.
import { memoryMayShow, memoryReadersOf, type MemoryDestination, type MemoryReaders } from "../memory/memory-audience.ts";
import type { RecordFact } from "./record-format.ts";

/** Where a fact is read: the `readers` mark of its line, as the record
 * grammar parses it (server/person-memory/record-format.ts). */
export function factReaders(fact: Pick<RecordFact, "readers">): MemoryReaders | null {
  const readers = fact.readers?.trim();
  return readers ? memoryReadersOf(` · readers ${readers} · `) : null;
}

/** The place a fact may be shown: null in a 1:1 of the person themself. */
export function turnDestination(audience: MemoryDestination | undefined): MemoryDestination | null {
  return audience && audience.kind !== "person" ? audience : null;
}

/** Whether this fact may be shown in this place. A fact with no mark stays. */
export function factMayShow(fact: Pick<RecordFact, "readers">, destination: MemoryDestination | undefined): boolean {
  const where = turnDestination(destination);
  if (!where) return true;
  return memoryMayShow(factReaders(fact), where);
}
