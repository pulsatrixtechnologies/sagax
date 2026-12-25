// The person's preference order (D-20261207-056), one file for the server.
// Absent for a person means today's behaviour. Mode 0600, atomic write.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { cleanOrderTokens, computerToken, preferredComputerKeys } from "../../shared/computer-order.ts";
import { writeFileAtomic } from "../atomic.ts";

const MAX_TOKENS = 40;

interface OrderFile {
  people?: Record<string, unknown>;
}

export class ComputerOrderStore {
  private people = new Map<string, string[]>();
  private file?: string;

  constructor(file?: string) {
    this.file = file;
    if (!file) return;
    try {
      const stored = JSON.parse(readFileSync(file, "utf8")) as OrderFile;
      const people = stored?.people;
      if (!people || typeof people !== "object") return;
      for (const [person, value] of Object.entries(people)) {
        if (!Array.isArray(value)) continue;
        const tokens = cleanOrderTokens(value.filter((item): item is string => typeof item === "string"));
        if (tokens.length) this.people.set(person, tokens.slice(0, MAX_TOKENS));
      }
    } catch { /* none yet, or unreadable: no order */ }
  }

  get(person: string): string[] | null {
    const row = this.people.get(person);
    return row ? [...row] : null;
  }

  /** Replace this person's order. A computer key they do not own is refused.
   * An empty list deletes the record, which is today's behaviour again. */
  set(person: string, order: readonly string[], ownedKeys: ReadonlySet<string>): string[] {
    if (!Array.isArray(order) || order.length > MAX_TOKENS) {
      throw Object.assign(new Error("order is a list of computer:<name> or cloud"), { status: 400, code: "computer_order" });
    }
    const tokens = cleanOrderTokens(order);
    for (const token of tokens) {
      if (token === "cloud") continue;
      if (!ownedKeys.has(token.slice("computer:".length))) {
        throw Object.assign(new Error("That computer is not in your list"), { status: 404, code: "computer_unknown" });
      }
    }
    if (tokens.length === 0) this.people.delete(person);
    else this.people.set(person, tokens);
    this.save();
    return tokens;
  }

  /** A merged computer keeps the rank of the name it had. */
  fold(person: string, from: string, into: string): void {
    const row = this.people.get(person);
    if (!row || !from || from === into) return;
    const source = computerToken(from);
    const target = computerToken(into);
    const at = row.indexOf(source);
    if (at < 0) return;
    const next = row.filter((token) => token !== source);
    if (!next.includes(target)) next.splice(Math.min(at, next.length), 0, target);
    this.people.set(person, next);
    this.save();
  }

  remove(person: string, host: string): void {
    const row = this.people.get(person);
    if (!row) return;
    const token = computerToken(host);
    if (!row.includes(token)) return;
    const next = row.filter((item) => item !== token);
    if (next.length === 0) this.people.delete(person);
    else this.people.set(person, next);
    this.save();
  }

  /** Account deletion: this person's order of computers. */
  forgetPerson(person: string): void {
    const who = person.trim().toLowerCase();
    let changed = false;
    for (const key of this.people.keys()) if (key.trim().toLowerCase() === who) changed = this.people.delete(key);
    if (changed) this.save();
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const people = Object.fromEntries([...this.people].map(([person, tokens]) => [person, tokens]));
    writeFileAtomic(this.file, `${JSON.stringify({ people })}\n`, { mode: 0o600 });
  }
}

/** The first online computer in the order.
 * `undefined`: no record, the caller keeps today's rule.
 * `null`: a record exists and nothing in it is reachable.
 * The iterable is copied once: a live map's iterator would be spent on the first host. */
export function firstRanked<T>(preferred: readonly string[] | null, entries: Iterable<T>, match: (entry: T, host: string) => boolean): T | null | undefined {
  if (!preferred) return undefined;
  const list = [...entries];
  for (const host of preferred) for (const entry of list) if (match(entry, host)) return entry;
  return null;
}

export function preferredHosts(order: readonly string[] | null, devices: readonly { key: string }[]): string[] | null {
  return preferredComputerKeys(order, devices);
}

// Moved to shared/computer-order.ts with the rest of the turn start (#7933).
export { routineUsesComputer, turnOrderChoice } from "../../shared/computer-order.ts";
