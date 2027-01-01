import type { IncomingMessage } from "node:http";
import type { WorkspaceBackupExportStatus } from "../../shared/workspace-backup.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { MaintenanceQueue } from "./workspace-backup-maintenance.ts";

/** `purpose` keeps the desktop's cloud backup apart from an export the person asks for on the same session. */
export type ExportInput = { password: string; clientState: Record<string, string>; purpose?: "cloud"; scope?: "full" | "essentials" };
/** The latest request that asked after a job: what it is made with, and whose access is checked when it runs. */
export type ExportAsker = { req: IncomingMessage; auth: RequestAuth; input: ExportInput };
type Ready = Extract<WorkspaceBackupExportStatus, { state: "ready" }>;
type Job = { requester: string; asker: ExportAsker; asked: number; callers: Set<string>; stop: AbortController; status: WorkspaceBackupExportStatus };

const failure = (message: string, status: number) => Object.assign(new Error(message), { status });
const pending = (job: Job) => job.status.state === "waiting" || job.status.state === "running";

/** Exports asked for and followed by short requests, so a wait as long as the writes last times out nobody.
 * One export per owner and purpose is queued: asking again follows it. */
export function createExportJobs(options: {
  /** Makes the archive once `queue` lets it, calling `started` as it begins. */
  produce: (asker: () => ExportAsker, queue: MaintenanceQueue, started: () => void) => Promise<Omit<Ready, "state">>;
  claim: MaintenanceQueue["claim"];
  describe: (error: unknown) => { error: string };
  discard: (id: string) => void;
  /** A queued export nobody asked after for this long is dropped. */
  idleMs: number;
  keptMs: number;
}) {
  const calls = new Map<string, Job>();
  const queued = new Map<string, Job>();
  const givenUp = new Set<string>();
  const gone = () => failure("This export is no longer held. Start it again.", 404);

  function forget(job: Job) {
    if (queued.get(job.requester) === job) queued.delete(job.requester);
    for (const key of job.callers) calls.delete(key);
  }
  function drop(job: Job) {
    job.stop.abort();
    forget(job);
  }
  /** The job has ended: its password is let go, and its answer is kept for a while. */
  function finish(job: Job, status: WorkspaceBackupExportStatus) {
    job.status = status;
    job.asker.input = { ...job.asker.input, password: "", clientState: {} };
    if (queued.get(job.requester) === job) queued.delete(job.requester);
    setTimeout(() => forget(job), options.keptMs).unref();
  }
  function follow(key: string, job: Job, req: IncomingMessage, auth: RequestAuth) {
    job.asker = { ...job.asker, req, auth };
    job.asked = Date.now();
    job.callers.add(key);
    calls.set(key, job);
    return job.status;
  }

  return {
    start(owner: string, id: string, asker: ExportAsker): WorkspaceBackupExportStatus {
      const key = `${owner}/${id}`;
      const repeated = calls.get(key);
      if (repeated) return follow(key, repeated, asker.req, asker.auth);
      if (givenUp.has(key)) throw gone();
      const requester = `${owner}/${asker.input.purpose ?? ""}`;
      const current = queued.get(requester);
      if (current) {
        if ((current.asker.input.scope ?? "full") !== (asker.input.scope ?? "full")) {
          throw failure("Another backup scope is in progress. Wait for it to finish.", 409);
        }
        // Still waiting: the archive is made with what was typed last. Already being made: only the same password follows it.
        if (current.status.state === "waiting") current.asker.input = asker.input;
        else if (current.asker.input.password !== asker.input.password) throw failure("Another backup operation is in progress. Wait for it to finish.", 409);
        return follow(key, current, asker.req, asker.auth);
      }
      const job: Job = { requester, asker, asked: Date.now(), callers: new Set(), stop: new AbortController(), status: { state: "waiting" } };
      queued.set(requester, job);
      follow(key, job, asker.req, asker.auth);
      void options.produce(() => job.asker, { signal: job.stop.signal, claim: options.claim }, () => { job.status = { state: "running" }; }).then(
        (ready) => {
          if (job.stop.signal.aborted) options.discard(ready.id);
          else finish(job, { state: "ready", ...ready });
        },
        (error: unknown) => {
          if (!job.stop.signal.aborted) finish(job, { state: "failed", status: (error as { status?: number }).status ?? 400, ...options.describe(error) });
        },
      );
      return job.status;
    },
    ask(owner: string, id: string, req: IncomingMessage, auth: RequestAuth): WorkspaceBackupExportStatus {
      const key = `${owner}/${id}`;
      const job = calls.get(key);
      if (!job) throw gone();
      return follow(key, job, req, auth);
    },
    /** A caller left. The export is dropped once nobody follows it; a finished one stays for its download. */
    cancel(owner: string, id: string): void {
      const key = `${owner}/${id}`;
      const job = calls.get(key);
      if (!job) {
        // Given up before its first ask arrived: that ask must queue nothing.
        givenUp.add(key);
        setTimeout(() => givenUp.delete(key), options.keptMs).unref();
        return;
      }
      job.callers.delete(key);
      calls.delete(key);
      if (!job.callers.size && pending(job)) drop(job);
    },
    expire(): void {
      for (const job of new Set(queued.values())) {
        if (job.status.state === "waiting" && Date.now() - job.asked > options.idleMs) drop(job);
      }
    },
  };
}
