// What one turn leaned on, kept until the reply is written, then cleared.
// A turn that fails still clears its list, so the next turn does not wear it.
import type { MemoryLeanEntry, MemoryLeanFact } from "../../shared/memory-lean.ts";

const pending = new Map<string, MemoryLeanEntry[]>();

function copyFact(fact: MemoryLeanFact): MemoryLeanFact {
  return { mark: fact.mark, date: fact.date, text: fact.text };
}

/** The records placed in the block and the facts a tool read, one list.
 * A fact already placed is not repeated. Empty is null. */
export function mergeLean(base: readonly MemoryLeanEntry[], extra: readonly MemoryLeanEntry[] = []): MemoryLeanEntry[] | null {
  const byId = new Map<string, MemoryLeanEntry>();
  for (const entry of [...base, ...extra]) {
    if (!entry?.id || !entry.facts?.length) continue;
    const prev = byId.get(entry.id);
    if (!prev) {
      byId.set(entry.id, { id: entry.id, title: entry.title, facts: entry.facts.map(copyFact) });
      continue;
    }
    const seen = new Set(prev.facts.map((fact) => fact.mark));
    for (const fact of entry.facts) {
      if (!fact.mark || seen.has(fact.mark)) continue;
      seen.add(fact.mark);
      prev.facts.push(copyFact(fact));
    }
  }
  const out = [...byId.values()];
  return out.length ? out : null;
}

/** Remember what this turn placed or read. A blank thread is ignored. */
export function noteTurnLean(threadId: string, entries: readonly MemoryLeanEntry[]): void {
  if (!threadId || !entries.length) return;
  const merged = mergeLean(pending.get(threadId) ?? [], entries);
  if (merged) pending.set(threadId, merged);
}

/** The list for this thread, then forgotten. Null when the turn leaned on nothing. */
export function takeTurnLean(threadId: string): MemoryLeanEntry[] | null {
  const found = pending.get(threadId) ?? null;
  pending.delete(threadId);
  return found && found.length ? found : null;
}
