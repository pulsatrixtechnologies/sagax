import { LidTurns } from "./lid-turns.ts";
import { readLidHeader } from "../lid-handoff.ts";
import { keptEntries } from "./kept-files.ts";
import type { ReturnCards } from "./lid-return-groups.ts";
import { randomUUID } from "node:crypto";
// The bridge's side of the lid-close handoff (#8850): what a sleeping
// computer's open jobs become (lid-capture.ts), and their return when that
// computer reconnects (lid-return.ts). Kept out of desktop-bridge.ts, which
// only says when: a sleep disconnect, the accepted edge, a connection, an
// account deletion.
import { captureSleepWork, HeldSleepWork, lidHandoffFiles, removeThreadBundles, type SleepJob } from "./lid-capture.ts";
import { computersWithBundles, removeBundles, removeClosedBundles, bundlesOf, returnBundle, type LidReturnHost, type LidReturnInput } from "./lid-return.ts";

/** Sign-in sessions remembered at once, to tell an ended one. */
const SESSIONS_MAX = 2000;

export type LidDelivery = Omit<LidReturnInput, "host">;

// Bot bundles from a single conversation and sleep collect their rule cards
// together. The next group waits for every bundle, including device approval.
type BundleJob = { run(): Promise<void>; finish(retries: ReturnBatches): void };
type Batch = { jobs: BundleJob[]; sent: Promise<void>; cards: ReturnCards };
export type ReturnBatches = Map<string, Batch>;

export class LidHandoffs {
  private readonly root: string | undefined;
  private readonly host: LidReturnHost | undefined;
  readonly turns: LidTurns;
  private readonly held = new HeldSleepWork();
  /** The returns in flight, by bundle, and the connection that
   * arrived meanwhile: it takes over when the one in flight ends. */
  private readonly running = new Set<string>();
  /** Serialize the whole return, including rule cards before the first device request. */
  private readonly queues = new Map<string, Promise<void>>();
  private readonly waiting = new Map<string, LidDelivery>();
  /** The contexts of a return's own requests: never captured as new work. */
  private readonly returning = new WeakSet<object>();
  /** A short network interruption does not start another wake. */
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
    this.turns = new LidTurns(host?.publishWait, host?.waitNotice, this.running);
    // Before any bundle sealed by an earlier run is opened, and so that the
    // sealer finds the ones it left plain (the order held-steers keeps).
    if (root) host?.atRest?.register(root, () => lidHandoffFiles(root));
  }

  /** A computer disconnected to sleep: its open writes wait for that edge.
   * Only a bot's write_file is kept, the one kind of job a bundle is made
   * of: a command, its variables or a model request are never held. */
  hold(person: string, computerId: string, sequence: number, jobs: SleepJob[]): void {
    if (!this.root) return;
    this.turns.sleeping(jobs);
    this.held.hold(person, computerId, sequence, jobs.filter((job) => job.operation.action === "write_file" && job.threadId !== undefined && job.botId !== undefined)
      .map(job => ({ ...job, startedBy: this.host?.turnStartFor?.(job.threadId!) })));
  }

  /** The server accepted that sleep: its jobs, and only its own, are written. */
  capture(person: string, computerId: string, sequence: number): void {
    this.wakes.delete(computerId);
    const jobs = this.held.take(person, computerId, sequence);
    if (this.root && jobs) captureSleepWork({ handoffRoot: this.root, person, computerId, sequence, jobs, captured: (dir, writes) => this.turns.captured(dir, computerId, writes), atRest: this.host?.atRest });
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
      if (known !== undefined && ended(known)) {
        this.turns.cancel(call => call.person === person && call.computerId === other);
        removeBundles(this.root, person, other);
      }
    }
    if (this.host) removeClosedBundles(this.root, person, this.host, dir => this.turns.cancel(call => call.directory === dir));
  }

  entries(person: string, threadId: string, device: Parameters<typeof keptEntries>[5]) {
    return keptEntries(this.root, this.host, person, threadId, this.running, device);
  }

  get returnHost() { return this.host; }

  retry(input: LidDelivery, directory: string, selected: Set<string>, batches: ReturnBatches) {
    this.start(directory, { ...input, selected }, batches);
  }

  deliver(input: LidDelivery): void {
    if (!this.root) return;
    const batches: ReturnBatches = new Map();
    for (const directory of bundlesOf(this.root, input.person, input.computerId)) this.start(directory, input, batches);
  }

  private start(key: string, input: LidDelivery, batches: ReturnBatches, answers = new Map<string, Promise<boolean>>()): void {
    if (this.running.has(key)) { this.waiting.set(key, input); return; }
    let header;
    try { header = readLidHeader(key, this.host?.atRest?.read)?.bundle; }
    catch { return; } // An incomplete bundle must not interrupt registration.
    if (!header) return;
    this.running.add(key);
    const computer = JSON.stringify([input.person, input.computerId]);
    const previous = this.queues.get(computer) ?? Promise.resolve();
    const id = JSON.stringify([computer, header.threadId, header.sequence, header.writtenAt]);
    let batch = batches.get(id);
    if (!batch) {
      const jobs: BundleJob[] = [];
      batch = { jobs, sent: Promise.resolve(), cards: new Map() };
      batches.set(id, batch);
      // Collect even nonadjacent bot bundles before the queue advances.
      const tail = previous.then(async () => {
        await Promise.allSettled(jobs.map(job => job.run()));
        // A reconnect during review must collect a fresh, complete list too.
        const retries: ReturnBatches = new Map();
        for (const job of jobs) job.finish(retries);
        if (this.queues.get(computer) === tail) this.queues.delete(computer);
      });
      this.queues.set(computer, tail);
    }
    const group = batch;
    const run = async () => {
      // A queued bundle has not asked yet. Start it on the latest connection.
      const current = this.waiting.get(key) ?? input;
      this.waiting.delete(key);
      if (current.wakeId !== input.wakeId) answers.clear();
      input = current;
      const send: LidDelivery["send"] = (operation, context) => {
        this.returning.add(context);
        const request = group.sent.then(() => {
          const latest = this.waiting.get(key);
          return (latest?.wakeId === input.wakeId ? latest : input).send(operation, context);
        });
        group.sent = request.then(() => {}, () => {});
        return request;
      };
      await returnBundle(key, { ...input, send, host: this.host, settled: (to, at) => this.turns.finish(key, to, at) }, answers, group.cards);
    };
    const finish = (retries: ReturnBatches) => {
      this.running.delete(key);
      const next = this.waiting.get(key);
      this.waiting.delete(key);
      if (next) this.start(key, next, retries, next.wakeId === input.wakeId ? answers : undefined);
    };
    group.jobs.push({ run, finish });
  }

  /** A conversation is deleted: what a sleep left for it goes with it, now,
   * like the rest of what the server kept for it. A return in flight stops
   * at its next file (lid-return.ts). */
  forgetThread(threadId: string): void {
    this.turns.cancel(call => call.threadId === threadId);
    this.held.forgetThread(threadId);
    if (this.root) removeThreadBundles(this.root, threadId);
  }

  /** Account deletion: this person's bundles and held work. */
  forgetPerson(person: string): void {
    for (const [id, wake] of this.wakes) if (wake.person === person) this.wakes.delete(id);
    this.turns.cancel(call => call.person === person);
    this.held.forgetPerson(person);
    if (this.root) removeBundles(this.root, person);
  }
}
