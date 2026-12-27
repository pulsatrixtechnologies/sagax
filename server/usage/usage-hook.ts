// #10591: the post-turn usage hook. When <data>/usage-hook.json names a
// command, every settled turn hands it one usage record on stdin (the row
// the ledger got: real model, engine, tokens, cost, who asked), so another
// system can read the spend for its own reports or billing. The ledger
// stays as it is; the hook is off until the file exists and says so, and
// only whoever controls the server can write that file (admin-only on a
// shared server). A failing, missing or slow hook never takes the turn down
// with it: it resolves, and its errors go to the background-error log.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reportBackgroundError } from "../background-error.ts";

export interface UsageHookConfig {
  /** The program to run, as a command line; the record arrives on stdin. */
  command: string;
  /** How long it may run before it is killed (ms). */
  timeoutMs: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 10 * 60_000;

/** The hook as configured, or null: no file, a broken file, or a file that
 * names no usable command all mean off. Read on every settle, so editing
 * the file applies from the next turn without a restart. */
export function readUsageHook(dataDir: string): UsageHookConfig | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(dataDir, "usage-hook.json"), "utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const { command, timeoutMs } = parsed as { command?: unknown; timeoutMs?: unknown };
  if (typeof command !== "string" || !command.trim()) return null;
  const timeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.min(Math.round(timeoutMs), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
  return { command, timeoutMs: timeout };
}

/** Run the configured hook with one settled record. Never rejects: the
 * turn that settles is already done, and the hook is bookkeeping on its
 * way out. */
export function fireUsageHook(dataDir: string, record: unknown): Promise<void> {
  const config = readUsageHook(dataDir);
  if (!config) return Promise.resolve();
  let payload: string;
  try {
    payload = JSON.stringify(record) + "\n";
  } catch (error) {
    // A record that will not serialise stays the hook's problem: the caller
    // fires this with void, so a rejection here would reach the process.
    reportBackgroundError(error);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let child;
    let pid;
    try {
      // Its own process group, so the timeout reaps the program the command
      // started and not only the shell (server/procs.ts does the same).
      child = spawn(config.command, {
        shell: true,
        stdio: ["pipe", "ignore", "ignore"],
        ...(process.platform === "win32" ? {} : { detached: true }),
      });
      pid = child.pid;
    } catch (error) {
      reportBackgroundError(error);
      resolve();
      return;
    }
    const finish = () => { clearTimeout(timer); resolve(); };
    // The shell may be gone while its program is not: the timer settles the
    // promise either way, so nothing here can hold the turn.
    const timer = setTimeout(() => {
      try {
        if (pid === undefined || process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-pid, "SIGKILL");
      } catch { /* already gone */ }
      resolve();
    }, config.timeoutMs);
    child.on("error", (error) => { reportBackgroundError(error); finish(); });
    child.on("close", finish);
    // A killed hook closes its pipe mid-write: not a failure of the turn.
    child.stdin.on("error", () => {});
    child.stdin.end(payload);
  });
}
