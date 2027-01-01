import { randomUUID } from "node:crypto";
import type { LidReturnHost } from "./lid-return-types.ts";
import { text, type ToolResult } from "./desktop-tool-result.ts";
import type { SleepJob } from "./lid-capture.ts";

const LIMIT_MS = 15 * 60_000;
type Outcome = "acquired" | "stopped" | "gave_up";
type Wait = {
  resource: string;
  started: number;
  count: number;
  outcome: Outcome;
  notice(expired: boolean, returning?: boolean): void;
};

type Pending = {
  sleeping?: boolean;
  settled?: boolean;
  person: string;
  threadId: string;
  active(): boolean;
  resolve(result: ToolResult): void;
  directory?: string;
  destination?: string;
  computerId?: string;
};

// Only the caller still waiting for this exact job can continue. A bundle
// read after restart has no live caller and cannot launch a second turn.
export class LidTurns {
  private readonly calls = new Map<string, Pending>();
  private timer?: NodeJS.Timeout;

  // The watchdog tracks one computer wait per thread, even when several
  // writes in the same turn are captured together.
  private readonly waits = new Map<string, Wait>();

  private readonly publish: LidReturnHost["publishWait"];

  private readonly notify: LidReturnHost["waitNotice"];

  private readonly running?: ReadonlySet<string>;

  constructor(publish?: LidReturnHost["publishWait"], notify?: LidReturnHost["waitNotice"], running?: ReadonlySet<string>) {
    this.running = running;
    this.publish = publish;
    this.notify = notify;
  }

  sleeping(jobs: SleepJob[]) {
    for (const job of jobs) {
      const call = this.calls.get(job.id);
      if (call) call.sleeping = true;
    }
  }

  private event(threadId: string, resource: string) {
    return { threadId, resource, eventId: randomUUID(), createdAt: new Date().toISOString(), provider: "harness" as const };
  }

  track(id: string, person: string, threadId: string, active: () => boolean, request: Promise<unknown>) {
    let call!: Pending;
    const returned = new Promise<ToolResult>(resolve => {
      call = { person, threadId, active, resolve };
      this.calls.set(id, call);
    });
    // The disconnect rejects the transport before the synchronous sleep
    // edge publishes its bundle. Only a published write owns the reply.
    return request.catch(error => {
      if (!call.directory && call.sleeping) return unconfirmed();
      if (!call.directory) throw error;
      return returned;
    }).finally(() => {
      this.calls.delete(id);
      const wait = call.directory && this.waits.get(threadId);
      if (wait && --wait.count === 0) {
        this.waits.delete(threadId);
        this.publish?.({ ...this.event(threadId, wait.resource), type: "turn.wait_ended",
          waitedMs: Date.now() - wait.started, outcome: wait.outcome });
      }
      if (!this.calls.size) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    });
  }

  captured(directory: string, computerId: string, jobs: SleepJob[]) {
    const seen = new Set<string>();
    for (const job of [...jobs].reverse()) {
      const path = job.operation.path;
      if (!path || seen.has(path)) continue;
      seen.add(path);
      const call = this.calls.get(job.id);
      if (!call || call.directory) continue;
      call.directory = directory;
      call.computerId = computerId;
      call.destination = path;
      const wait = this.waits.get(call.threadId);
      if (wait) wait.count++;
      else {
        const resource = "computer:desktop:" + computerId;
        const { person, threadId } = call;
        const botId = job.botId;
        const notice = (expired: boolean, returning?: boolean) => {
          try {
            if (botId) this.notify?.({ person, botId, threadId, limitMs: LIMIT_MS, expired, returning });
          } catch { /* A failed chat append must not strand the tool call. */ }
        };
        this.waits.set(threadId, { resource, started: Date.now(), count: 1, outcome: "acquired", notice });
        notice(false);
        this.publish?.({ ...this.event(call.threadId, resource), type: "turn.wait_started" });
      }
      // A stopped turn must release its pending request even if the
      // computer never connects again.
      this.timer ??= setInterval(() => this.sweep(), 1000).unref();
    }
  }

  private settle(call: Pending, outcome: Outcome, result: ToolResult) {
    if (call.settled) return;
    call.settled = true;
    const wait = this.waits.get(call.threadId);
    if (wait && wait.outcome !== "gave_up" && outcome !== "acquired") {
      wait.outcome = outcome;
      if (outcome === "gave_up") wait.notice(true, this.returning(call));
    }
    call.resolve(result);
  }

  private returning(call: Pending) {
    return Boolean(call.directory && this.running?.has(call.directory));
  }

  private check(call: Pending) {
    const wait = this.waits.get(call.threadId);
    if (!wait || call.settled) return false;
    if (!call.active()) this.settle(call, "stopped", ended());
    else if (Date.now() - wait.started >= LIMIT_MS) {
      this.settle(call, "gave_up", text(this.returning(call)
        ? "The file return is pending. Do not repeat the write."
        : "The wait expired. The file is kept on the server for return when the computer wakes up. Do not repeat the write.", true));
    }
    return !call.settled;
  }

  private sweep() {
    for (const call of this.calls.values()) if (call.directory) this.check(call);
  }

  finish(directory: string, destination: string, at?: string) {
    for (const call of this.calls.values()) {
      if (call.directory !== directory || call.destination !== destination || !this.check(call)) continue;
      this.settle(call, "acquired", at ? text("Verified the returned file at " + at) : unconfirmed());
    }
  }

  cancel(matches: (item: Pending) => boolean) {
    for (const call of this.calls.values()) if (call.directory && matches(call)) this.settle(call, "stopped", ended());
  }
}

const unconfirmed = () => text("The file return was not confirmed. Check the conversation before retrying.", true);
const ended = () => text("The turn ended before the file return was confirmed.", true);
