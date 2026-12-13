// Kernel of the packaged-server boot wait (see issue #506): poll a freshly
// forked child's /api/health until it either proves its identity, we learn
// some other process owns the port, or the wall-clock budget runs out.
//
// Extracted from electron/main.mjs so the failure modes below can carry
// regression tests without booting Electron (main.mjs is not importable in a
// bare node test — importing it starts the whole app bootstrap).
//
// - The budget is wall-clock and shared by every step: each in-flight probe is
//   aborted at the remaining deadline, so a server that accepts connections
//   but never answers cannot wedge the launcher past its own timeout.
// - ANY HTTP answer on the port proves somebody owns it. Only our own child's
//   identity payload counts as ready; everything else (a 404/503 from an
//   unrelated app, wrong pid, non-JSON body) is reported as a foreign owner
//   immediately instead of burning the rest of the budget re-polling a port
//   we will never win.
// - The expected pid must be read as a GETTER at response time, not captured
//   when the caller forks: Electron's utilityProcess assigns proc.pid on the
//   async `spawn` event, so a value grabbed right after fork() is still
//   undefined and our own freshly-bound child would fail the identity match
//   and be reaped as a "foreign owner" on its very first health answer.
import { isOwnHealth } from "./legacy-names.mjs";

// A healthy child usually binds within a few seconds of fork, and a refused
// loopback connect costs well under a millisecond, so poll briskly over that
// window. Slower boots fall back to the old interval, which keeps a boot that
// never listens to a few hundred probes over the whole budget.
export const BOOT_PROBE_FAST_INTERVAL_MS = 25;
export const BOOT_PROBE_FAST_WINDOW_MS = 5_000;
export const BOOT_PROBE_INTERVAL_MS = 500;

export const SERVER_BOOT_TIMEOUT_MS = 60_000;
export const SERVER_LISTENING_GRACE_MS = 180_000;
const LISTENING_LINE = "openmausbot server on ";

// How often a live server child is asked for its mutation capability while it has
// not confirmed it. A capability the child never read leaves the window on the
// pairing screen for the rest of the session, and a post is a few hundred bytes:
// the ask repeats rather than leave a set-up machine looking unconfigured.
export const DESKTOP_AUTH_RETRY_INTERVAL_MS = 2_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function listeningSignal() {
  let tail = "";
  let heard = false;
  return {
    hear(chunk) {
      if (heard) return;
      const text = tail + chunk;
      tail = text.slice(-LISTENING_LINE.length);
      heard = text.includes(LISTENING_LINE);
    },
    heard: () => heard,
  };
}

/**
 * A boot that ran out of time while this child is still ours is not a dead
 * server (#6833). Stopping it posts a shutdown the child reads only once it
 * finishes loading, which shuts down a server that was only slow, and the
 * recovery dialog says the bot server stopped while that process is still
 * coming up. Keep it and adopt it when it answers. A switch pauses the
 * supervisor and must still reap the child it started.
 *
 * @param {{ outcome?: string }} identity
 * @param {{ exited?: boolean, current?: boolean, shuttingDown?: boolean, paused?: boolean }} state
 */
export function keepSlowBootChild(identity, { exited = false, current = false, shuttingDown = false, paused = false } = {}) {
  return identity?.outcome === "timeout" && current === true && exited !== true && shuttingDown !== true && paused !== true;
}

/** @param {number} port @param {{ outcome: string, waitedMs?: number }} identity */
export function bootFailureMessage(port, identity) {
  if (identity.outcome === "exited") return `child on port ${port} exited before answering /api/health`;
  if (identity.outcome === "foreign-owner") return `port ${port} answered health checks from another process`;
  if (identity.outcome === "ready") return `child on port ${port} answered after it stopped being the current server`;
  if (identity.outcome === "owner-auth-unavailable") return `child on port ${port} could not confirm desktop authorization`;
  return `child on port ${port} did not answer /api/health within ${Math.round((identity.waitedMs ?? 0) / 1000)}s`;
}

/**
 * Hand the desktop's mutation capability to the server child and wait until it
 * says it took it (the desktop mutation-token post, answered by the child's
 * accepted reply).
 *
 * The post made on the `spawn` event races the child's own listener
 * registration: server/index.ts attaches its private parent-port listener only
 * once its module has finished loading, so a capability sent earlier can be
 * lost, and without it the window cannot sign in locally: it shows the pairing
 * screen on a machine that is already set up. The child answers as soon as it
 * can read messages, so re-sending here both repairs the lost post and proves
 * the capability landed before the boot is called good.
 *
 * Applying the capability is idempotent, so calling this again is safe.
 * Resolves false when the child exits, cannot receive the post, or never
 * answers within `timeoutMs`.
 */
export function confirmDesktopAuthorization(proc, { token, companionToken, timeoutMs = 5_000 }) {
  return new Promise((resolve) => {
    const finish = (accepted) => {
      clearTimeout(timer);
      proc.off("message", onMessage);
      proc.off("exit", onExit);
      resolve(accepted);
    };
    const onMessage = (message) => {
      if (message?.type === "openmausbot:desktop-mutation-token-accepted") finish(true);
    };
    const onExit = () => finish(false);
    const timer = setTimeout(onExit, timeoutMs);
    // Listener first, then the post: a child that answers inline must not be
    // answered before anything is listening for the answer.
    proc.on("message", onMessage);
    proc.once("exit", onExit);
    try {
      proc.postMessage({ type: "openmausbot:desktop-mutation-token", token, companionToken });
    } catch {
      finish(false);
    }
  });
}

/**
 * Ask a live server child for its mutation capability until it answers.
 *
 * One ask is not enough on the early-listener route: the window is already open,
 * the capability may have been posted before the child could read it, and a health
 * answer that never arrives says the boot is slow, not that the child cannot read.
 * So the ask repeats, and stops with the child: `isCurrent` goes false when the
 * child exits (electron/server-supervisor.mjs clears it on the `exit` event), and
 * it also stops when the app quits, or as soon as the child acknowledges.
 *
 * `confirm` must resolve false for a child that does not answer, never reject:
 * the caller has nobody to await this with.
 *
 * The refusal is said once, on the first ask that went unanswered: that is the
 * moment the window can be showing the pairing screen, which is what an operator
 * needs in the boot log. The repeats stay quiet, so a child that never answers
 * cannot fill the log.
 */
async function confirmDesktopAuthorizationWhileChildLives({
  proc, port, capability, isCurrent, shuttingDown, log, confirm,
  sleep = defaultSleep, intervalMs = DESKTOP_AUTH_RETRY_INTERVAL_MS,
  onChildReadable = () => {},
}) {
  let reported = false;
  while (isCurrent() && !shuttingDown()) {
    if (await confirm(proc, capability)) {
      // The child just proved it can read a private message. The spawn-time
      // grant of this computer races that same listener and is lost until now.
      onChildReadable(proc);
      return;
    }
    if (!reported) {
      reported = true;
      log(`port ${port}: the server has not confirmed desktop authorization; the window may ask to pair`);
    }
    await sleep(intervalMs);
  }
}

/** Post the capability pair to the server child the way the app does the moment
 * the child spawns. A child that cannot receive it yet is not a failed boot:
 * the boot confirms the capability once the server answers, below. */
export function syncDesktopMutationToken(proc, { token, companionToken }, log = () => {}) {
  try {
    proc.postMessage({ type: "openmausbot:desktop-mutation-token", token, companionToken });
  } catch (error) {
    log(`desktop mutation capability sync failed: ${error?.message ?? error}`);
  }
}

/**
 * What the boot's identity means now that the server child has answered.
 *
 * The window signs in locally only once the child holds this app's mutation
 * capability, so the capability is confirmed here instead of trusted from the
 * `spawn` post, which races the child's own listener registration; see
 * confirmDesktopAuthorization above for the re-send and its acknowledgement.
 *
 * - An identity that came from the server's own /api/health proves the child is
 *   listening, so an acknowledgement that never arrives is a broken boot: it
 *   comes back as `owner-auth-unavailable` and the caller fails it like any
 *   other boot failure. A shutdown already under way is not a refusal.
 * - The early listener (server/early-listener.ts) says the port is open while the
 *   server is still loading, so the window opens now and nothing is asked yet: the
 *   child cannot read a message, and the boot keeps its speed. The capability goes
 *   when the probe is over, whichever way it ended. A health answer proves the
 *   child can read; a health timeout only says the boot ran out of budget, which
 *   says nothing about a child that is still loading, and either way the one post
 *   made on `spawn` may already have been lost. A refusal there is logged, not
 *   fatal, and the ask repeats while the child lives: a slow boot then ends up
 *   authorized instead of leaving a set-up machine on the pairing screen.
 *
 * Returns the identity the caller should act on.
 */
export async function authorizeDesktopServerBoot({
  proc, port, probe, identity, capability, isCurrent,
  shuttingDown = () => false, log = () => {}, confirm = confirmDesktopAuthorization,
  sleep = defaultSleep, retryIntervalMs = DESKTOP_AUTH_RETRY_INTERVAL_MS,
  onChildReadable = () => {},
}) {
  if (identity.outcome !== "ready" || !isCurrent()) return identity;
  if (!identity.earlyListener) {
    if (await confirm(proc, capability)) {
      onChildReadable(proc);
      return identity;
    }
    return shuttingDown() ? identity : { outcome: "owner-auth-unavailable", waitedMs: identity.waitedMs };
  }
  void (async () => {
    // The probe always settles within the boot budget; a probe that somehow
    // rejects settles as a timeout here, which still leaves a live child to ask.
    const late = await probe.then((outcome) => outcome, () => ({ outcome: "timeout" }));
    if (late?.outcome === "exited") return;
    await confirmDesktopAuthorizationWhileChildLives({
      proc, port, capability, isCurrent, shuttingDown, log, confirm, sleep, intervalMs: retryIntervalMs,
      onChildReadable,
    });
  })();
  return identity;
}

/**
 * @param {{
 *   port: number,
 *   pid: () => number | undefined,
 *   bootTimeoutMs: number,
 *   isExited?: () => boolean,
 *   isListening?: () => boolean,
 *   listeningGraceMs?: number,
 *   now?: () => number,
 *   sleep?: (ms: number) => Promise<void>,
 *   fetchImpl?: typeof fetch,
 * }} options
 * @returns {Promise<{ outcome: "ready" | "foreign-owner" | "timeout" | "exited", latencyMs?: number, waitedMs?: number }>}
*/
export async function pollServerIdentity({
  port,
  pid,
  bootTimeoutMs,
  isExited = () => false,
  isListening = () => false,
  listeningGraceMs = 0,
  now = Date.now,
  sleep = defaultSleep,
  fetchImpl = globalThis.fetch,
}) {
  const startedAt = now();
  const deadline = () => startedAt + bootTimeoutMs + (isListening() ? listeningGraceMs : 0);
  for (;;) {
    if (isExited()) return { outcome: "exited" };
    const remainingMs = Math.max(0, deadline() - now());
    if (remainingMs <= 0) return { outcome: "timeout", waitedMs: now() - startedAt };

    let res;
    try {
      res = await fetchImpl(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(remainingMs),
      });
    } catch {
      // Not up yet, or this probe ran into the wall-clock budget — either way
      // back off (fast inside the usual boot window, the slow interval after
      // it), then let the loop condition decide.
      const intervalMs =
        now() - startedAt < BOOT_PROBE_FAST_WINDOW_MS ? BOOT_PROBE_FAST_INTERVAL_MS : BOOT_PROBE_INTERVAL_MS;
      await sleep(Math.min(intervalMs, Math.max(1, deadline() - now())));
      continue;
    }
    const body = await res.json().catch(() => null);
    // Body consumption is covered by the same abort signal as fetch. If it
    // reaches the deadline, a null body means the probe timed out, not that a
    // different process answered on the port.
    if (now() >= deadline()) return { outcome: "timeout", waitedMs: now() - startedAt };
    // Read the expected pid NOW, after the response landed: until the child's
    // `spawn` event fires the getter yields undefined, and a child that has
    // not spawned cannot be the one answering — so an answer during that
    // window is genuinely somebody else's.
    const expectedPid = pid();
    const identified =
      res.ok &&
      expectedPid !== undefined &&
      isOwnHealth(body) &&
      body.pid === expectedPid &&
      body.static;
    if (!identified) return { outcome: "foreign-owner" };
    // A response that finishes after the budget must not count as a healthy
    // boot: re-check the clock before declaring victory.
    if (now() >= deadline()) return { outcome: "timeout", waitedMs: now() - startedAt };
    return { outcome: "ready", latencyMs: now() - startedAt };
  }
}
