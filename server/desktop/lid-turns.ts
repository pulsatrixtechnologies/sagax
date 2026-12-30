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
      if (!call) continue;
      call.directory = directory;
      call.computerId = computerId;
      call.destination = path;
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
