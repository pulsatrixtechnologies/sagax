import type { ExecFileOptions } from "node:child_process";

import { enginesBinDir, isAppInstalledCli, updateNpmEngine } from "./engine-install.ts";
import { describeSpawnFailure, execCli } from "../procs.ts";

type ExecCli = (
  cli: string,
  args: string[],
  options: ExecFileOptions,
  callback: (error: Error | null, stdout: string, stderr?: string) => void,
) => void;

const FALLBACK = "Run `claude update` in Terminal, then refresh Engines.";

/** Refusal when this server's image pins Claude Code (engines.lock.json).
 * Updating the CLI in place would drift from the lock until the next deploy. */
export const PINNED_CLAUDE_UPDATE_ERROR =
  "This server's image pins Claude Code. To move it to a new release, change its version in engines.lock.json and redeploy the image.";

export const PINNED_CLAUDE_UPDATE_CODE = "engine_pinned";

/** When the image self-check owns this Claude, refuse an in-place update. */
export function pinnedClaudeUpdateRefusal(pinned: boolean): { status: 409; error: string; code: string } | null {
  if (!pinned) return null;
  return { status: 409, error: PINNED_CLAUDE_UPDATE_ERROR, code: PINNED_CLAUDE_UPDATE_CODE };
}

/** Claude Code's npm package: the one ClaudeDriver's install descriptor names. */
export const CLAUDE_CODE_PACKAGE = "@anthropic-ai/claude-code";

/** True when `cli` runs the copy Settings installed into the app's own npm
 * prefix (engine-install.ts). That copy shadows every other one on PATH, and
 * `claude update` cannot update it: Claude's updater reinstalls through the
 * first npm it finds, which updates some other copy and leaves this one as it
 * was. A configured path or wrapper is never the app's copy. */
export function isAppInstalledClaude(cli: string, binDir: string = enginesBinDir()): boolean {
  return isAppInstalledCli(cli, binDir);
}

/** How the copy the app installed is updated: the way it was installed. */
export interface AppCopy {
  owns: (cli: string) => boolean;
  reinstall: (cli: string, env: NodeJS.ProcessEnv) => Promise<void>;
}

/** The copy the app installed into its prefix under `baseDir` (the data
 * folder by default), and how the person's own Update moves it. */
export function appInstalledClaudeCopy(baseDir?: string): AppCopy {
  return {
    owns: (cli) => isAppInstalledClaude(cli, enginesBinDir(baseDir)),
    // The person asked for it (Settings' Update, the chat's "Claude Code is
    // too old"): the newest release, never below the copy installed
    // (`pkg@>=<installed>`). The tested version is the automatic pass's
    // (server/engines/engine-tested-update.ts), never this button's.
    reinstall: (cli, env) => updateNpmEngine(CLAUDE_CODE_PACKAGE, { cli, env, ...(baseDir ? { baseDir } : {}) }),
  };
}

const appCopy: AppCopy = appInstalledClaudeCopy();

function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  return typeof stderr === "string"
    ? stderr
    : Buffer.isBuffer(stderr)
      ? stderr.toString("utf8")
      : "";
}

function run(
  execute: ExecCli,
  cli: string,
  args: string[],
  options: ExecFileOptions,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execute(cli, args, options, (error, stdout, stderr) => {
      if (error) {
        if ((error as { stderr?: unknown }).stderr === undefined && stderr) {
          Object.assign(error, { stderr });
        }
        reject(error);
      }
      else resolve(stdout);
    });
  });
}

function updateFailure(error: unknown, cli: string): Error {
  const err = error instanceof Error ? error : new Error(String(error));
  const processError = err as NodeJS.ErrnoException & { killed?: boolean };
  if (processError.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return new Error(`Claude update produced too much output. ${FALLBACK}`);
  }
  if (typeof processError.code === "string") {
    return new Error(`${describeSpawnFailure(processError, cli).message}. ${FALLBACK}`);
  }
  if (processError.killed) {
    return new Error(`Claude update timed out after 3 minutes. ${FALLBACK}`);
  }
  const detail = (stderrOf(err).trim() || err.message).split("\n")[0].slice(0, 400);
  return new Error(`Claude update failed${detail ? `: ${detail}` : ""}. ${FALLBACK}`);
}

/** Update the Claude Code that `cli` runs, then prove which version it now
 * reports: Claude's own updater, or npm for the copy the app installed. The
 * caller owns the environment so credentials can be stripped before the
 * executable (including a configured wrapper) is launched. */
export async function updateClaudeCli(
  cli: string,
  env: NodeJS.ProcessEnv,
  execute: ExecCli = execCli,
  own: AppCopy = appCopy,
): Promise<{ version: string }> {
  if (own.owns(cli)) {
    try {
      await own.reinstall(cli, env);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Claude update failed: ${message}`);
    }
  } else {
    try {
      await run(execute, cli, ["update"], {
        env,
        timeout: 180_000,
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
      });
    } catch (error) {
      throw updateFailure(error, cli);
    }
  }

  try {
    const stdout = await run(execute, cli, ["--version"], {
      env,
      timeout: 10_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
    const version = stdout.trim().split("\n")[0];
    if (!version) throw new Error("Claude returned an empty version");
    return { version };
  } catch {
    throw new Error("Claude finished updating, but Sagax could not verify the installed version. Refresh Engines to check it.");
  }
}
