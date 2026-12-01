// Whole-file saves asked for while one synchronous pass runs (one runtime event's delivery, a turn's start) are written
// once when the pass returns, before anything else can run: the files hold what they would have held at every point
// the server yields to the event loop, with one write instead of one per change.

let depth = 0;
const pending = new Map<object, () => void>();

export function batchSaves<T>(run: () => T): T {
  beginSaves();
  try {
    return run();
  } finally {
    endSaves();
  }
}

/** The same pass, opened by hand, for one that yields between stretches of synchronous work: open before a stretch,
 * close before each yield, so the stretch's saveSoon writes land once, at its end, not once per change. */
export function beginSaves(): void {
  depth += 1;
}

/** Closes one stretch (or the whole pass): what its saves asked for writes now. */
export function endSaves(): void {
  if (depth === 0) return;
  depth -= 1;
  if (depth === 0) writePending();
}

/** Writes `owner`'s pending save now, if the running batch holds one: what is about to be shown lands on disk first.
 * A failed write throws here, as it would outside a batch, so nothing is shown that the file does not hold. */
export function flushSaves(owner: object): void {
  const write = pending.get(owner);
  if (!write) return;
  pending.delete(owner);
  write();
}

/** One pass that yields between stretches of synchronous work (the routine scheduler's, upstream #4260): `begin` a
 * stretch, run each await `around` (closed while it runs, its own synchronous start included), `end` the pass. `shown`
 * comes before anything the pass shows: while a stretch is open, `owner`'s pending save is written first. */
export class SaveStretches {
  private open = false;
  private readonly owner: object;
  constructor(owner: object) { this.owner = owner; }
  begin(): void { if (!this.open) { beginSaves(); this.open = true; } }
  end(): void { if (this.open) { this.open = false; endSaves(); } }
  async around<T>(work: () => Promise<T>): Promise<T> { this.end(); try { return await work(); } finally { this.begin(); } }
  shown(): void { if (this.open) flushSaves(this.owner); }
}

/** Writes now, or once at the end of the running batch; `owner` keeps one pending write per file. */
export function saveSoon(owner: object, write: () => void): void {
  if (depth === 0) write();
  else pending.set(owner, write);
}

function writePending(): void {
  while (pending.size) {
    const [owner, write] = pending.entries().next().value!;
    pending.delete(owner);
    try {
      write();
    } catch (error) {
      // The changes stay in memory and the next save of the file writes them; a failed save never ends the pass early.
      console.error("a batched save failed; the next save of the file retries it", error);
    }
  }
}
