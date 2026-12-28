// Share one assertion between local bot work (including on battery) and
// scheduled routines (plugged in). The display can still sleep.
import fs from "node:fs";
import path from "node:path";

export const ROUTINE_WAKE_POLL_MS = 60_000;

/** The assertion type: keeps the system from idle-sleeping while allowing
 * the display to turn off — the same one the companion uses. */
export const ROUTINE_WAKE_BLOCKER = "prevent-app-suspension";

/** Should the hold be on? Pure, so it can be tested without Electron. */
export function routineWakeDecision({ enabled, onBattery, status }) {
  if (!enabled) return { hold: false, reason: "off", at: null };
  if (onBattery) return { hold: false, reason: "battery", at: null };
  if (!status || status.hold !== true) return { hold: false, reason: "idle", at: null };
  return { hold: true, reason: status.reason === "running" ? "running" : "due", at: typeof status.at === "number" ? status.at : null };
}

// ── the remembered toggle ────────────────────────────────────────────────
// The same saved preference controls both reasons.
const settingsFile = (userData) => path.join(userData, "routine-wake.json");

export function routineWakeSettings(userData) {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return { keepAwake: parsed?.keepAwake !== false };
  } catch {
    return { keepAwake: true };
  }
}

/** Temp-and-rename, so a crash mid-write never leaves a truncated file. */
export function rememberRoutineWake(userData, keepAwake) {
  const file = settingsFile(userData);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify({ keepAwake: keepAwake !== false }, null, 2));
    fs.renameSync(temporary, file);
  } catch {
    try {
      fs.unlinkSync(temporary);
    } catch {
      /* never created, or already renamed */
    }
  }
}

/**
 * The poller. `deps`:
 * - fetchStatus(): Promise<{hold, reason?, at?} | null> — the server's answer, null when unreachable
 * - isOnBattery(): boolean
 * - blocker: { start(type): id, stop(id), isStarted(id): boolean } — Electron's powerSaveBlocker
 * - settings(): { keepAwake: boolean }
 * - log(line)
 */
export function createRoutineWakeHold(deps) {
  let blockerId = null;
  let generation = 0;
  const holding = () => blockerId !== null && deps.blocker.isStarted(blockerId);
  let timer = null;
  let last = { hold: false, reason: "idle", at: null };

  const apply = (decision) => {
    if (decision.hold && !holding()) {
      blockerId = deps.blocker.start(ROUTINE_WAKE_BLOCKER);
      deps.log?.(`routine wake: holding this computer awake (${decision.reason}${decision.at ? ` at ${new Date(decision.at).toISOString()}` : ""})`);
    } else if (!decision.hold && blockerId !== null) {
      if (deps.blocker.isStarted(blockerId)) deps.blocker.stop(blockerId);
      blockerId = null;
      deps.log?.(`routine wake: released (${decision.reason})`);
    }
    last = decision;
  };

  let working = false;
  let grace = null;
  let schedule = null;
  const refresh = () => {
    const enabled = deps.settings().keepAwake;
    if (!enabled) {
      clearTimeout(grace);
      grace = null;
    }
    if (enabled && (working || grace)) {
      apply({ hold: true, reason: working ? "working" : "finishing", at: null });
    } else {
      apply(routineWakeDecision({ enabled, onBattery: deps.isOnBattery(), status: schedule }));
    }
  };

  const poll = async () => {
    const current = ++generation;
    const status = await Promise.resolve()
      .then(() => deps.fetchStatus())
      .catch(() => null);
    if (generation !== current) return state();
    schedule = status;
    refresh();
    return state();
  };

  const state = () => ({ ...last, keepAwake: deps.settings().keepAwake, onBattery: deps.isOnBattery() });

  return {
    /** Idempotent: a server that comes back up starts nothing twice. */
    start() {
      if (timer) return;
      void poll();
      timer = setInterval(() => void poll(), deps.pollMs ?? ROUTINE_WAKE_POLL_MS);
      timer.unref?.();
    },
    setWorking(active) {
      if (working === active) return;
      working = active;
      clearTimeout(grace);
      grace = null;
      if (!working && last.reason === "working") {
        grace = setTimeout(() => {
          grace = null;
          refresh();
        }, 60_000);
        grace.unref?.();
      }
      refresh();
    },
    stop() {
      clearTimeout(grace);
      grace = null;
      working = false;
      schedule = null;
      generation++;
      if (timer) clearInterval(timer);
      timer = null;
      apply({ hold: false, reason: "stopped", at: null });
    },
    poll,
    state,
    holding,
  };
}
