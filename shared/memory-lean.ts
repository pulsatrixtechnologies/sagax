/** One fact a reply leaned on. The date and the words, never an excerpt,
 * never the item it was read from. */
export interface MemoryLeanFact {
  mark: string;
  date: string;
  text: string;
}

/** One record a reply leaned on. Absent on a reply that leaned on nothing. */
export interface MemoryLeanEntry {
  id: string;
  title: string;
  facts: MemoryLeanFact[];
}

/** One chip under a reply: the record, opened later at the first fact placed. */
export interface MemoryLeanChip {
  id: string;
  title: string;
  mark: string;
}

/** The chips under a reply, in the order the records were placed. A record
 * with no fact placed draws nothing. */
export function memoryLeanChips(entries: readonly MemoryLeanEntry[]): MemoryLeanChip[] {
  const chips: MemoryLeanChip[] = [];
  for (const entry of entries) {
    const fact = entry.facts[0];
    if (!fact) continue;
    chips.push({ id: entry.id, title: entry.title, mark: fact.mark });
  }
  return chips;
}
