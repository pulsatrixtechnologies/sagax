import { readFileSync } from "node:fs";
import { writeFileAtomic } from "../atomic.ts";
import { devicePowerState } from "../../shared/device-power.ts";

type Sleep = { person: string; computerId: string; sequence: number };
type RecordOfPower = Sleep & { asleepAt?: number };

// The sequence is the durable high-water mark for capture. Lot 2 can claim
// each sequence after its last checkpoint, including after a server restart.
// handoffOnLidChange currently takes a lid sensor and work, not a power edge.
export class BridgePower {
  private rows = new Map<string, RecordOfPower>();
  private file?: string;
  onSleep?: (sleep: Sleep) => void;

  constructor(devicesFile?: string) {
    if (!devicesFile) return;
    this.file = devicesFile + ".power";
    try {
      for (const row of JSON.parse(readFileSync(this.file, "utf8")) as RecordOfPower[]) {
        if (typeof row.person === "string" && typeof row.computerId === "string" && Number.isSafeInteger(row.sequence)) {
          this.rows.set(this.key(row.person, row.computerId), row);
        }
      }
    } catch { /* first start */ }
  }

  private key(person: string, computerId: string) {
    return JSON.stringify([person, computerId]);
  }

  state(person: string, computerId: string | undefined, connected: boolean, now: number) {
    const lastSeenAt = computerId ? this.rows.get(this.key(person, computerId))?.asleepAt : undefined;
    return devicePowerState({ connected, now, lastSeenAt: lastSeenAt ?? null, powerHint: lastSeenAt === undefined ? undefined : "sleep" });
  }

  /** Account deletion: what was recorded of this person's computers. */
  forgetPerson(person: string): void {
    let changed = false;
    for (const [key, row] of this.rows) if (row.person.trim().toLowerCase() === person.trim().toLowerCase()) { this.rows.delete(key); changed = true; }
    if (changed && this.file) writeFileAtomic(this.file, JSON.stringify([...this.rows.values()]), { mode: 0o600 });
  }

  // Only an authorized disconnect can leave the device asleep. A replay on
  // connect delivers a missed edge while the new registration stays awake.
  update(person: string, computerId: string, sequence?: number, asleepAt?: number) {
    const key = this.key(person, computerId);
    const before = this.rows.get(key);
    const previous = before?.sequence ?? 0;
    const sleep = sequence === previous + 1;
    const row = { person, computerId, sequence: sleep ? sequence : previous, asleepAt: sleep ? asleepAt : undefined };
    if (sleep || before?.asleepAt !== undefined) {
      this.rows.set(key, row);
      if (this.file) {
        try {
          writeFileAtomic(this.file, JSON.stringify([...this.rows.values()]), { mode: 0o600 });
        } catch {
          // Do not acknowledge an uncommitted edge. The desktop will replay.
          if (before) this.rows.set(key, before);
          else this.rows.delete(key);
          return { computerId, sleepSequence: previous };
        }
      }
      if (sleep) {
        try { this.onSleep?.({ person, computerId, sequence }); }
        catch { /* The committed sequence remains available for capture. */ }
      }
    }
    return { computerId, sleepSequence: row.sequence };
  }
}
