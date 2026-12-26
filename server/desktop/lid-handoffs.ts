import { randomUUID } from "node:crypto";
// The bridge's side of the lid-close handoff (#8850): what a sleeping
// computer's open jobs become (lid-capture.ts), and their return when that
// computer reconnects (lid-return.ts). Kept out of desktop-bridge.ts, which
// only says when: a sleep disconnect, the accepted edge, a connection, an
// account deletion.
import { captureSleepWork, HeldSleepWork, lidHandoffFiles, removeThreadBundles, type SleepJob } from "./lid-capture.ts";
import { computersWithBundles, removeBundles, removeClosedBundles, returnSleepWork, type LidReturnHost, type LidReturnInput } from "./lid-return.ts";

/** Sign-in sessions remembered at once, to tell an ended one. */
const SESSIONS_MAX = 2000;

export type LidDelivery = Omit<LidReturnInput, "handoffRoot" | "host">;

export class LidHandoffs {
  private readonly root: string | undefined;
  private readonly host: LidReturnHost | undefined;
  private readonly held = new HeldSleepWork();
  /** The returns in flight, by person and computer, and the connection that
   * arrived meanwhile: it takes over when the one in flight ends. */
  private readonly running = new Set<string>();
  private readonly waiting = new Map<string, LidDelivery>();
  /** The contexts of a return's own requests: never captured as new work. */
  private readonly returning = new WeakSet<object>();
  /** The sign-in session behind each computer id seen since this start. */
  private readonly wakes = new Map<string, { person: string; id: string; lastSeen?: number }>();

  offline(person: string, computerId: string, seen: number): void {
    const wake = this.wakes.get(computerId);
    if (wake?.person === person) wake.lastSeen = seen;
  }

  wakeId(person: string, computerId: string, now: number, onlineMs: number): string {
    const previous = this.wakes.get(computerId);
    const same = previous?.person === person && (previous.lastSeen === undefined || now - previous.lastSeen < onlineMs);
    const id = same ? previous.id : randomUUID();
    this.wakes.delete(computerId);
    this.wakes.set(computerId, { person, id });
    while (this.wakes.size > SESSIONS_MAX) this.wakes.delete(this.wakes.keys().next().value!);
    return id;
  }

  private readonly sessions = new Map<string, string>();

  /** `root`: where bundles are kept. Without one nothing is captured. */
  constructor(root: string | undefined, host?: LidReturnHost) {
    this.root = root;
    this.host = host;
    // Before any bundle sealed by an earlier run is opened, and so that the
    // sealer finds the ones it left plain (the order held-steers keeps).
    if (root) host?.atRest?.register(root, () => lidHandoffFiles(root));
  }

  /** A computer disconnected to sleep: its open writes wait for that edge.
   * Only a bot's write_file is kept, the one kind of job a bundle is made
   * of: a command, its variables or a model request are never held. */
  hold(person: string, computerId: string, sequence: number, jobs: SleepJob[]): void {
    if (!this.root) return;
    this.held.hold(person, computerId, sequence, jobs.filter((job) => job.operation.action === "write_file" && job.threadId !== undefined && job.botId !== undefined));
  }

  /** The server accepted that sleep: its jobs, and only its own, are written. */
  capture(person: string, computerId: string, sequence: number): void {
    this.wakes.delete(computerId);
    const jobs = this.held.take(person, computerId, sequence);
    if (this.root && jobs) captureSleepWork({ handoffRoot: this.root, person, computerId, sequence, jobs, atRest: this.host?.atRest });
  }

  /** Whether a job's context is a return's own request. */
  isReturn(context: object | undefined): boolean {
    return context !== undefined && this.returning.has(context);
  }

  /** A computer connected under this sign-in session. The bundles of the
   * person's computers whose session is known to have ended go: no computer
   * can ever connect as them again. So do the bundles of a conversation
   * that is gone. */
  connected(person: string, computerId: string, session: string, ended: (session: string) => boolean): void {
    this.sessions.delete(computerId);
    this.sessions.set(computerId, session);
    while (this.sessions.size > SESSIONS_MAX) this.sessions.delete(this.sessions.keys().next().value!);
    if (!this.root) return;
    for (const other of computersWithBundles(this.root, person)) {
      const known = other === computerId ? undefined : this.sessions.get(other);
      if (known !== undefined && ended(known)) removeBundles(this.root, person, other);
    }
    if (this.host) removeClosedBundles(this.root, person, this.host);
  }

  /** Return this computer's bundles on its live registration. One return at
   * a time per computer; a newer connection takes over when it ends. */
  deliver(input: LidDelivery): void {
    if (!this.root) return;
    const root = this.root;
    const key = JSON.stringify([input.person, input.computerId]);
    if (this.running.has(key)) { this.waiting.set(key, input); return; }
    this.running.add(key);
    const send: LidDelivery["send"] = (operation, context) => { this.returning.add(context); return input.send(operation, context); };
    void returnSleepWork({ ...input, send, handoffRoot: root, host: this.host })
      .catch(() => { /* the next connection tries again */ })
      .finally(() => {
        this.running.delete(key);
        const next = this.waiting.get(key);
        this.waiting.delete(key);
        if (next) this.deliver(next);
      });
  }

  /** A conversation is deleted: what a sleep left for it goes with it, now,
   * like the rest of what the server kept for it. A return in flight stops
   * at its next file (lid-return.ts). */
  forgetThread(threadId: string): void {
    this.held.forgetThread(threadId);
    if (this.root) removeThreadBundles(this.root, threadId);
  }

  /** Account deletion: this person's bundles and held work. */
  forgetPerson(person: string): void {
    for (const [id, wake] of this.wakes) if (wake.person === person) this.wakes.delete(id);
    this.held.forgetPerson(person);
    if (this.root) removeBundles(this.root, person);
  }
}
