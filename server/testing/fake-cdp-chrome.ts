// A stand-in for the headless Chrome in the widget capture-path tests.
// The renderer starts it like any Chrome (spawn, the DevTools pipe on
// stdio 3 and 4); it answers the CDP subset the checker uses (canned
// successes, a Page.loadEventFired after each Page.navigate for draw())
// and logs every command it receives as one JSON line.
//
// A real Chrome forgives a capture that forgets its about:blank reset
// (the next draw navigates anyway), so the capture path's call order is
// only observable against this stand-in.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface FakeCdpChrome {
  /** The renderer's chromePath. POSIX: a shell script that runs the stand-in.
   * Windows: the stand-in itself, which the checker starts with node.
   * Either way the stand-in ignores the renderer's Chrome arguments. */
  chromePath: string;
  /** Every CDP command received, in order. */
  commands(): Array<{ method: string; params: Record<string, unknown> }>;
  stop(): void;
}

const script = fileURLToPath(new URL("./fake-cdp-chrome.cjs", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "sagax-fake-cdp-"));
const logFile = join(directory, "commands.log");
// The renderer spawns chromePath with its Chrome arguments. On POSIX a
// shell shim runs the stand-in and keeps its stderr, the command log.
// Windows cannot spawn that shim (ENOENT on an extensionless script), so
// chromePath is the stand-in itself and the checker starts it with node.
// The stand-in appends the command log to SAGAX_FAKE_CDP_LOG.
const windows = process.platform === "win32";
const shim = join(directory, "chrome");
if (!windows) {
  writeFileSync(shim, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@" 2>> ${JSON.stringify(logFile)}\n`, { mode: 0o755 });
  chmodSync(shim, 0o755);
}

/** Start the stand-in: `commands()` reads the log file it fills. */
export function launchFakeCdpChrome(): FakeCdpChrome {
  process.env.SAGAX_FAKE_CDP_LOG = logFile;
  // POSIX only: a process to stop with the shim. On Windows this spawn is
  // the ENOENT the capture test was failing on, and the renderer starts the
  // stand-in itself.
  const child: ChildProcess | null = windows
    ? null
    : spawn(shim, [], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });
  return {
    chromePath: windows ? script : shim,
    commands: () => {
      let text = "";
      try { text = readFileSync(logFile, "utf8"); } catch { return []; }
      return text.split("\n").filter(Boolean).flatMap((line) => {
        try {
          const message = JSON.parse(line) as { method?: string; params?: Record<string, unknown>; id?: number };
          return message.method && message.id === undefined ? [{ method: message.method, params: message.params ?? {} }] : [];
        } catch { return []; }
      });
    },
    stop: () => {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      if (process.env.SAGAX_FAKE_CDP_LOG === logFile) delete process.env.SAGAX_FAKE_CDP_LOG;
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
