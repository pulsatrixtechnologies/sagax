// Boat stops a synchronous POST /boxes/{id}/commands after about 30 s: it answers
// 200 with timedOut, exitCode 143 and SIGTERM, and the process is gone. Its gateway
// also answers 502 after about 40 s when a box is too slow to answer at all. A
// command that may run that long is started detached (answers at once with a
// processId) and followed with GET /boxes/{id}/commands/{id} until it ends or the
// caller's own time is up. A relay that does not forward detached runs the command
// synchronously and answers with its result, which is taken as it comes.
import { setTimeout as delay } from "node:timers/promises";

import { assertBoatNotDeleting, boatFetch } from "./boat.ts";
import type { AppConfig } from "../config.ts";

export const COMMAND_WALL = {
  /** Callers that give no more than this send the command the synchronous way. */
  syncSafeMs: 25_000,
  /** End of each output stream once the command has ended: 256 KiB. */
  tailBytes: 262_144,
  /** While it runs only this much is read (each read is thrown away but the last). */
  runningTailBytes: 12_000,
  pollMs: [40, 80, 150, 300, 600, 1_200, 2_000] as const,
  readTimeoutMs: 15_000,
} as const;

export interface CommandOutcome {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** The caller's time ran out; with processId the command may still be running. */
  timedOut?: true;
  processId?: number;
  /** The gateway could not reach the machine (502, 504, 52x) when the command was sent. */
  unanswered?: true;
  /** A 503, which may be a relay's account-wide refusal rather than this machine. */
  busy?: true;
  /** The provider stopped a synchronous command at its 30 s limit. */
  providerLimit?: true;
  /** Only the end of the output came back. */
  outputCut?: true;
  /** The computer restarted or lost track of the command. */
  lost?: true;
}

export const COMMAND_LOST =
  "The cloud computer restarted or lost track of this command, so its exit code is unknown. Look at the files it writes to see how far it got.";

const unansweredStatus = (status: number): boolean =>
  status === 502 || status === 504 || (status >= 520 && status < 530);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Runs `command` to its end however long it takes, within `timeoutMs`. */
export async function runToEnd(
  cfg: AppConfig,
  boxId: string,
  command: string,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal },
): Promise<CommandOutcome> {
  assertBoatNotDeleting(boxId);
  const deadline = Date.now() + timeoutMs;
  const within = (ms: number) => {
    const limit = AbortSignal.timeout(Math.max(1, ms));
    return signal ? AbortSignal.any([signal, limit]) : limit;
  };
  const res = await boatFetch(cfg, `/boxes/${boxId}/commands`, {
    method: "POST",
    body: JSON.stringify({ command, detached: true }),
    signal: within(timeoutMs),
  });
  const body: any = await res.json().catch(() => null);
  if (unansweredStatus(res.status)) {
    return { ok: false, exitCode: null, stdout: "", stderr: "", unanswered: true };
  }
  if (!res.ok) {
    return {
      ok: false,
      exitCode: null,
      stdout: text(body?.stdout),
      stderr: text(body?.stderr),
      ...(res.status === 503 ? { busy: true as const } : {}),
    };
  }
  const processId = body?.processId;
  // Relay ignored detached and answered synchronously.
  if (processId === undefined && (typeof body?.exitCode === "number" || body?.timedOut === true)) {
    return {
      ok: body.exitCode === 0,
      exitCode: body.exitCode ?? null,
      stdout: text(body.stdout),
      stderr: text(body.stderr),
      ...(body.timedOut === true ? { timedOut: true as const, providerLimit: true as const } : {}),
    };
  }
  if (!Number.isSafeInteger(processId) || processId < 1) {
    return {
      ok: false,
      exitCode: null,
      stdout: "",
      stderr: "The cloud computer did not say which process it started, so the command may be running.",
    };
  }
  let last: any = null;
  for (let read = 0; ; read++) {
    const pause = COMMAND_WALL.pollMs[Math.min(read, COMMAND_WALL.pollMs.length - 1)]!;
    await delay(Math.min(pause, Math.max(0, deadline - Date.now())), undefined, { signal }).catch(() => undefined);
    signal?.throwIfAborted();
    if (Date.now() >= deadline) {
      return {
        ok: false,
        exitCode: null,
        stdout: text(last?.stdout),
        stderr: text(last?.stderr),
        timedOut: true,
        processId,
      };
    }
    let status: Response;
    let seen: any;
    try {
      status = await boatFetch(
        cfg,
        `/boxes/${boxId}/commands/${processId}?tailBytes=${COMMAND_WALL.runningTailBytes}`,
        { signal: within(Math.min(COMMAND_WALL.readTimeoutMs, deadline - Date.now())) },
      );
      seen = await status.json().catch(() => null);
    } catch {
      signal?.throwIfAborted();
      continue;
    }
    if (status.status === 404 || (status.ok && seen?.known === false)) {
      return { ok: false, exitCode: null, stdout: text(last?.stdout), stderr: COMMAND_LOST, lost: true };
    }
    if (!status.ok || typeof seen?.running !== "boolean") continue;
    last = seen;
    if (seen.running) continue;
    let whole = false;
    try {
      const full = await boatFetch(
        cfg,
        `/boxes/${boxId}/commands/${processId}?tailBytes=${COMMAND_WALL.tailBytes}`,
        { signal: within(COMMAND_WALL.readTimeoutMs) },
      );
      const fullBody: any = await full.json().catch(() => null);
      if (full.ok && fullBody?.running === false) {
        seen = fullBody;
        whole = true;
      }
    } catch {
      signal?.throwIfAborted();
    }
    const exitCode = Number.isInteger(seen.exitCode) ? (seen.exitCode as number) : null;
    const lost = seen.status === "lost";
    return {
      ok: exitCode === 0,
      exitCode,
      stdout: text(seen.stdout),
      stderr: lost && !text(seen.stderr) ? COMMAND_LOST : text(seen.stderr),
      ...(seen.stdoutTruncated === true ||
      seen.stderrTruncated === true ||
      (!whole &&
        (text(seen.stdout).length >= COMMAND_WALL.runningTailBytes ||
          text(seen.stderr).length >= COMMAND_WALL.runningTailBytes))
        ? { outputCut: true as const }
        : {}),
      ...(lost ? { lost: true as const } : {}),
    };
  }
}
