// Stopping the desktop's local server child (#6833: moved out of the boot
// caller unchanged, plus the graceful/forced choice a never-adopted child
// needs). The exit promise a child's registration hands us is the authority
// on whether the child is gone. Also the listing of the data folder beside
// credentials.bin, which the child's environment reads for the credential
// reset key (moved unchanged too).
import fs from "node:fs";
import path from "node:path";

export const UTILITY_SERVER_STOP_TIMEOUT_MS = 6_500;

export function listUserDataNames(credentialsFile) {
  try { return fs.readdirSync(path.dirname(credentialsFile)); } catch { return []; }
}

/** true once the child is gone. `exited` is the promise its tracked exit
 * resolves (undefined when nobody tracked the child: it is gone anyway). */
export async function stopUtilityServer(proc, exited, timeoutMs = UTILITY_SERVER_STOP_TIMEOUT_MS, options = {}) {
  if (!proc) return true;
  if (!exited) return false;
  const kill = () => {
    try {
      proc.kill();
    } catch {
      // The tracked exit promise below is still the authority. A throw can mean
      // the process crossed the exit boundary immediately before kill().
    }
  };
  const exitWithin = (ms) => {
    let timer;
    return Promise.race([
      exited.then(() => true),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
        timer.unref?.();
      }),
    ]).finally(() => clearTimeout(timer));
  };
  // The server's graceful stop (server/process/graceful-shutdown.ts): its
  // turns drain and its deferred saves land. Windows has no SIGTERM, and
  // kill() there ends the process at once, so it is asked over the parent
  // port, and killed only when it did not stop in time (#4107, #3812).
  // A child that never became ready has not registered that listener yet.
  // The message would be delivered when the server finishes loading and
  // would shut down a process that was only slow (#6833). Callers that have
  // not adopted the child pass { graceful: false } and kill it directly.
  const graceful = options?.graceful !== false;
  let asked = false;
  if (graceful) {
    try {
      proc.postMessage({ type: "sagax:graceful-stop" });
      asked = true;
    } catch {
      // Already gone, or its port closed: kill() below.
    }
  }
  const windowsAsked = asked && process.platform === "win32";
  if (!windowsAsked) kill();
  const stopped = await exitWithin(timeoutMs);
  if (stopped || !windowsAsked) return stopped;
  kill();
  return exitWithin(timeoutMs);
}