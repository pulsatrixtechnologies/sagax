// A stand-in for the headless Chrome in the widget capture-path tests.
// The renderer starts it like any Chrome (spawn, the DevTools pipe on
// stdio 3 and 4); it answers the CDP subset the checker uses (canned
// successes, a Page.loadEventFired after each Page.navigate for draw())
// and logs every command it receives as one JSON line on its stderr.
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
  /** The renderer's chromePath: a shell script that runs the stand-in with
   * the renderer's own arguments (which the stand-in ignores). */
  chromePath: string;
  /** Every CDP command received, in order. */
  commands(): Array<{ method: string; params: Record<string, unknown> }>;
  stop(): void;
}

const script = fileURLToPath(new URL("./fake-cdp-chrome.cjs", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "sagax-fake-cdp-"));
const logFile = join(directory, "commands.log");
// The renderer spawns chromePath with its Chrome arguments; the shim
// forwards them to the stand-in and keeps its stderr, the command log.
const shim = join(directory, "chrome");
writeFileSync(shim, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@" 2>> ${JSON.stringify(logFile)}\n`, { mode: 0o755 });
chmodSync(shim, 0o755);

/** Start the stand-in: `commands()` reads the log file it fills. */
export function launchFakeCdpChrome(): FakeCdpChrome {
  const child: ChildProcess = spawn(shim, [], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });
  return {
    chromePath: shim,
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
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
