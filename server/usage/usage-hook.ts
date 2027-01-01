// #10591: the post-turn usage hook. When <data>/usage-hook.json names a
// command, every settled turn hands it one usage record on stdin (the row
// the ledger got: real model, engine, tokens, cost, who asked), so another
// system can read the spend for its own reports or billing. The ledger
// stays as it is; the hook is off until the file exists and says so, and
// only whoever controls the server can write that file (admin-only on a
// shared server). A failing, missing or slow hook never takes the turn down
// with it: it resolves and logs serialization, launch, nonzero exit,
// signal and timeout failures to the background error log.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reportBackgroundError } from "../background-error.ts";
import { scrubHookEnv } from "../hooks/lifecycle-hooks.ts";
import { killCliTree } from "../procs.ts";

export interface UsageHookConfig {
  /** The executable alone; the record arrives on stdin. */
  command: string;
  args: string[];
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
  return parseHookCommand(parsed);
}

export function parseHookCommand(parsed: unknown): UsageHookConfig | null {
  if (!parsed || typeof parsed !== "object") return null;
  const { command, args = [], timeoutMs } = parsed as Record<string, unknown>;
  if (typeof command !== "string" || !command.trim()) return null;
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) return null;
  const timeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.min(Math.round(timeoutMs), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
  return { command, args, timeoutMs: timeout };
}

// After a successful Windows exit taskkill cannot find the parent. Only
// follow children born during this invocation, checking creation time again
// before using their PID. No command text or arguments enter the script.
function reapWindowsHookChildren(parent: number, started: number, ended: number): void {
  const script = `
    $ErrorActionPreference = 'Stop'
    Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${parent}' -Property ProcessId,CreationDate | ForEach-Object {
      $born = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()
      if ($born -ge ${started} -and $born -le ${ended}) {
        $child = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
        if ($child -and ([DateTimeOffset]$child.StartTime).ToUnixTimeMilliseconds() -eq $born) {
          taskkill.exe /PID $child.Id /T /F | Out-Null
        }
      }
    }`;
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, timeout: 5000 }, (error) => {
      if (error) reportBackgroundError(new Error("Hook child cleanup failed"));
    });
}

// Run a server hook without a shell, in a separate process group. The usage
// hook keeps the server's environment and may leave work behind: hooks in use
// rely on both. A confined program (the context command) gets the lifecycle
// hook environment, and its children end with it.
export function spawnServerHook(config: UsageHookConfig, output: "pipe" | "ignore", confined = false) {
  const started = Date.now();
  const child = spawn(config.command, config.args, {
    ...(confined ? { env: scrubHookEnv(process.env, process.cwd()) } : {}),
    windowsHide: true,
    stdio: ["pipe", output, "ignore"],
    detached: process.platform !== "win32",
  });
  // Descendants can hold stdout open after their parent exits, delaying close.
  if (confined) child.once("exit", () => {
    if (process.platform !== "win32") stopServerHook(child, reportBackgroundError);
    else if (child.pid) reapWindowsHookChildren(child.pid, started, Date.now());
  });
  return child;
}

export function stopServerHook(child: ChildProcess, onError: (error: unknown) => void): void {
  try {
    if (process.platform === "win32") void killCliTree(child).catch(onError);
    else if (child.pid === undefined) child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch { /* already gone */ }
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
    try {
      child = spawnServerHook(config, "ignore");
    } catch (error) {
      reportBackgroundError(error);
      resolve();
      return;
    }
    // Timeout, error and close can describe the same failure.
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (error) reportBackgroundError(error);
      resolve();
    };
    const timer = setTimeout(() => {
      finish(new Error(`Usage hook timed out after ${config.timeoutMs} ms`));
      stopServerHook(child, reportBackgroundError);
    }, config.timeoutMs);
    child.on("error", finish);
    child.on("close", (code, signal) => {
      if (signal) finish(new Error(`Usage hook stopped by signal ${signal}`));
      else if (code !== 0) finish(new Error(`Usage hook exited with status ${code}`));
      else finish();
    });
    // A killed hook closes its pipe mid-write: not a failure of the turn.
    child.stdin!.on("error", () => {});
    child.stdin!.end(payload);
  });
}
