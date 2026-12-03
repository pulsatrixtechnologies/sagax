// Whole-file saves asked for while one synchronous pass runs (one runtime event's delivery, a turn's start) are written
// once when the pass returns, before anything else can run: the files hold what they would have held at every point
// the server yields to the event loop, with one write instead of one per change.

let depth = 0;
const pending = new Map<object, () => void>();
/** An owner whose pass holds its writes (SaveStretches.hold): closing a stretch does not write it, so a pass that
 * yields writes once per group of changes instead of once per await (#5956). */
const held = new Set<object>();
/** What a held owner asked to have published, in order, once the file holds it. */
const shows = new Map<object, (() => void)[]>();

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
 * A failed write throws here, as it would outside a batch, so nothing is shown that the file does not hold.
 * What `owner` was holding back to publish is published right after, so the rows it shows follow the file. */
export function flushSaves(owner: object): void {
  const write = pending.get(owner);
  if (write) {
    pending.delete(owner);
    write();
  }
  publish(owner);
}

/** One pass that yields between stretches of synchronous work (the routine scheduler's, upstream #4260): `begin` a
 * stretch, run each await `around` (closed while it runs, its own synchronous start included), `end` the pass. `shown`
 * comes before anything the pass shows: while a stretch is open, `owner`'s pending save is written first.
 *
 * A pass that also `hold`s (#5956) keeps its writes to its own boundaries: closing a stretch no longer writes it, one
 * group of changes rides one whole-file write. What it wants published (`show`) waits for the next write, so the rule
 * holds that nothing is shown before the file holds it. `commit` closes a group, `finish` closes the pass. */
export class SaveStretches {
  private open = false;
  private holding = false;
  private readonly owner: object;
  constructor(owner: object) { this.owner = owner; }
  begin(): void { if (!this.open) { beginSaves(); this.open = true; } }
  end(): void { if (this.open) { this.open = false; endSaves(); } }
  async around<T>(work: () => Promise<T>): Promise<T> { this.end(); try { return await work(); } finally { this.begin(); } }
  shown(): void { if (this.open) flushSaves(this.owner); }
  /** How many rows a held pass is waiting to publish: what its next write will carry. */
  queued(): number { return (shows.get(this.owner) ?? []).length; }
  /** Opens the pass's hold: from here its writes land at its own boundaries, one per group. */
  hold(): void { this.holding = true; held.add(this.owner); }
  /** A group boundary: `write` takes the whole file as it stands (a file that already holds these bytes is left
   * alone), then everything held back is published. A write that fails throws here, as a save outside a batch does,
   * so the caller keeps its own state back and nothing of the group is published. */
  commit(write: () => void): void {
    // The owner's own save builds the same bytes `write` does, and `write` runs last: one write, not two.
    pending.delete(this.owner);
    write();
    publish(this.owner);
  }
  /** Closes the pass: its last write lands, then everything it held back is published. */
  finish(): void {
    this.holding = false;
    held.delete(this.owner);
    this.end();
    flushSaves(this.owner);
  }
  /** Publishes `row` once the file holds it: as `shown` does outside a held pass, and with the next group write
   * inside one. `row` runs when it is published, so what it publishes is the state the file has. */
  show(row: () => void): void {
    if (!this.holding) { this.shown(); row(); return; }
    const queue = shows.get(this.owner);
    if (queue) queue.push(row);
    else shows.set(this.owner, [row]);
  }
}

/** Writes what `produce` returns now, or once at the end of the running batch; `owner` keeps one pending write per file. */
export function saveSoon(owner: object, write: () => void): void {
  if (depth === 0) write();
  else pending.set(owner, write);
}

function writePending(): void {
  // The live map, not a copy: an owner whose save queues another save lands that one in the same pass, as it always did.
  for (const [owner, write] of pending) {
    // A held pass keeps its write for its next boundary; the other owners land theirs.
    if (held.has(owner)) continue;
    pending.delete(owner);
    try {
      write();
    } catch (error) {
      // The changes stay in memory and the next save of the file writes them; a failed save never ends the pass early.
      console.error("a batched save failed; the next save of the file retries it", error);
    }
  }
}

function publish(owner: object): void {
  const queue = shows.get(owner);
  if (!queue) return;
  shows.delete(owner);
  for (const row of queue) row();
}
