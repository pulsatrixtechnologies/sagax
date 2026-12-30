import { randomUUID } from "node:crypto";
import type { LidReturnHost } from "./lid-return-types.ts";
import { text, type ToolResult } from "./desktop-tool-result.ts";
import type { SleepJob } from "./lid-capture.ts";

type Pending = {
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
  private readonly waits = new Map<string, { resource: string; started: number; count: number }>();

  private readonly publish: LidReturnHost["publishWait"];

  constructor(publish?: LidReturnHost["publishWait"]) { this.publish = publish; }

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
      if (!call.directory) throw error;
      return returned;
    }).finally(() => {
      this.calls.delete(id);
      const wait = call.directory && this.waits.get(threadId);
      if (wait && --wait.count === 0) {
        this.waits.delete(threadId);
        this.publish?.({ ...this.event(threadId, wait.resource), type: "turn.wait_ended",
          waitedMs: Date.now() - wait.started, outcome: active() ? "acquired" : "stopped" });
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
        this.waits.set(call.threadId, { resource, started: Date.now(), count: 1 });
        this.publish?.({ ...this.event(call.threadId, resource), type: "turn.wait_started" });
      }
      // A stopped turn must release its pending request even if the
      // computer never connects again.
      this.timer ??= setInterval(() => this.cancel(item => !item.active()), 1000).unref();
    }
  }

  finish(directory: string, destination: string, at?: string) {
    for (const call of this.calls.values()) {
      if (call.directory !== directory || call.destination !== destination) continue;
      call.resolve(!call.active() ? ended() : at
        ? text("Verified the returned file at " + at)
        : text("The file return was not confirmed. Check the conversation before retrying.", true));
    }
  }

  cancel(matches: (item: Pending) => boolean) {
    for (const call of this.calls.values()) if (call.directory && matches(call)) call.resolve(ended());
  }
}

const ended = () => text("The turn ended before the file return was confirmed.", true);
