// The sources of a person's Memory that exist today, counted from the
// records themselves: every fact names, under "## Sources", where it was
// read. `sources.md` in the person's folder is the same list as plain text.
import { recordSources } from "./record-format.ts";
import type { StoredRecord } from "./record-store.ts";

export interface MemorySource {
  /** The source's id, as the source lines of the records spell it. */
  id: string;
  /** Read by default; "removed" comes with the removal of a source. */
  state: "on";
  /** Facts that name this source, and the records that hold them. */
  facts: number;
  records: number;
  /** The last day something of this source was read. */
  lastRead: string | null;
}

export function memorySources(records: readonly StoredRecord[], alsoOn: readonly string[] = []): MemorySource[] {
  const found = new Map<string, { marks: Set<string>; records: Set<string>; lastRead: string | null }>();
  for (const id of alsoOn) found.set(id, { marks: new Set(), records: new Set(), lastRead: null });
  for (const record of records) {
    for (const line of recordSources(record.doc)) {
      const entry = found.get(line.source) ?? { marks: new Set<string>(), records: new Set<string>(), lastRead: null };
      entry.marks.add(`${record.id}^${line.mark}`);
      entry.records.add(record.id);
      if (line.read && (entry.lastRead === null || line.read > entry.lastRead)) entry.lastRead = line.read;
      found.set(line.source, entry);
    }
  }
  return [...found].map(([id, entry]) => ({ id, state: "on" as const, facts: entry.marks.size, records: entry.records.size, lastRead: entry.lastRead }))
    .sort((a, b) => b.facts - a.facts || a.id.localeCompare(b.id));
}

/** `sources.md`: one line per source, readable in any editor. */
export function renderSourcesFile(sources: readonly MemorySource[]): string {
  const lines = sources.map((source) => `- ${source.id} · ${source.state}${source.lastRead ? ` · last read ${source.lastRead}` : ""} · ${source.facts} ${source.facts === 1 ? "fact" : "facts"} in ${source.records} ${source.records === 1 ? "record" : "records"}`);
  return `# Sources\n\n${lines.join("\n")}${lines.length ? "\n" : ""}`;
}
