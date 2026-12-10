import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PageActionResult } from "../../shared/page-actions.ts";
import { writeFileAtomic } from "../atomic.ts";

interface Intent {
  key: string;
  digest: string;
  requestId: string;
  row: string;
}

interface SavedIntent {
  digest: string;
  result: PageActionResult;
  waitingForApproval?: true;
}

export function pageActionHash(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Reserve an intention before sending. An interrupted reservation can be
 * reconciled by reading the row, but it can never initiate another write. */
export class PageActionExecutor {
  private readonly inFlight = new Set<string>();
  private readonly rows = new Map<string, Promise<unknown>>();

  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  status(key: string, requestId: string, digest?: string, resumeApproval = false): PageActionResult | undefined {
    let saved: SavedIntent;
    try {
      saved = JSON.parse(readFileSync(this.path(key), "utf8")) as SavedIntent;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (digest !== undefined && digest !== saved.digest) return { requestId, state: "refused", reason: "request_id_reused" };
    if (saved.waitingForApproval) return resumeApproval ? undefined : saved.result;
    return saved.result.state === "pending" && !this.inFlight.has(key)
      ? { requestId, state: "unknown", reason: "response_lost" }
      : saved.result;
  }

  waitForApproval({ key, digest, requestId }: Intent): void {
    if (!this.status(key, requestId, digest)) {
      this.save(key, { digest, result: { requestId, state: "pending", reason: "ask_first" }, waitingForApproval: true });
    }
  }

  decline({ key, digest, requestId }: Intent): void {
    const pending = this.status(key, requestId, digest);
    if (pending?.reason === "ask_first") this.save(key, { digest, result: { requestId, state: "refused", reason: "declined" } });
  }

  async run(input: Intent, send: () => Promise<PageActionResult>): Promise<PageActionResult> {
    const { key, digest, row, requestId } = input;
    const existing = this.status(key, requestId, digest, true);
    if (existing) return existing;
    this.save(key, { digest, result: { requestId, state: "pending" } });
    this.inFlight.add(key);
    const previous = this.rows.get(row) ?? Promise.resolve();
    const work = previous.then(send, send);
    this.rows.set(row, work);
    try {
      const result = await work.catch((): PageActionResult => ({ requestId, state: "unknown", reason: "response_lost" }));
      this.save(key, { digest, result });
      return result;
    } finally {
      this.inFlight.delete(key);
      if (this.rows.get(row) === work) this.rows.delete(row);
    }
  }

  private path(key: string): string {
    return join(this.directory, pageActionHash([key]));
  }

  private save(key: string, saved: SavedIntent): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    writeFileAtomic(this.path(key), JSON.stringify(saved), { mode: 0o600 });
  }
}
