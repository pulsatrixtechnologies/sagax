import { existsSync } from "node:fs";
import { join } from "node:path";

/** A minute, unless SAGAX_SERVE_READY_TIMEOUT_MS says otherwise. */
const READY_TIMEOUT_DEFAULT_MS = 60_000;
/** A restore is checked and copied before the server listens. Stopping it
 * part-way makes the next launch start that restore over. */
const RESTORE_READY_TIMEOUT_MS = 30 * 60_000;
const READY_TIMEOUT_MIN_MS = 5_000;
const READY_TIMEOUT_MAX_MS = 60 * 60_000;

const DURATION = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/;
const UNIT: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 24 * 3_600_000 };

function configuredReadyTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.SAGAX_SERVE_READY_TIMEOUT_MS?.trim();
  if (!raw) return READY_TIMEOUT_DEFAULT_MS;
  // A bare number is milliseconds, as the variable's name says. `5m` and the like also read.
  const text = /^\d+$/.test(raw) ? `${raw}ms` : raw;
  const match = DURATION.exec(text);
  const unit = match?.[2] ?? "s";
  const ms = match ? Math.round(Number(match[1]) * (UNIT[unit] ?? Number.NaN)) : Number.NaN;
  if (!Number.isFinite(ms) || ms < READY_TIMEOUT_MIN_MS || ms > READY_TIMEOUT_MAX_MS) return READY_TIMEOUT_DEFAULT_MS;
  return ms;
}

/** How long `serve` waits for the server's HTTP health before giving up.
 * An unreadable timeout keeps one minute. At least half an hour while a backup
 * restore is waiting in the data folder (`.backups/pending-restore.json`). */
export function serveReadyTimeoutMs(env: NodeJS.ProcessEnv): number {
  const dataDir = env.SAGAX_DATA_DIR;
  const restoring = Boolean(dataDir && existsSync(join(dataDir, ".backups", "pending-restore.json")));
  return Math.max(configuredReadyTimeoutMs(env), restoring ? RESTORE_READY_TIMEOUT_MS : 0);
}

/** Words after "within" when the server never answers. One minute keeps the usual sentence. */
export function serveNotReadyWithin(ms: number): string {
  if (ms === 60_000) return "a minute";
  if (ms > 0 && ms % 60_000 === 0) return `${ms / 60_000} minutes`;
  return `${Math.max(1, Math.round(ms / 1000))} seconds`;
}
