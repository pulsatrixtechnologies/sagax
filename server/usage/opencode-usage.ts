// #9043: OpenCode Go's allowance, read through the person's own OpenCode
// CLI: `opencode api GET /api/experimental/usage/limits` prints the
// signed-in account's rolling, weekly and monthly Go meters. There is no
// token file to read and no HTTP call to make: the CLI holds the login.
// The parser is pure; the spawn lives here so plan-usage.ts stays small.
import { execCli } from "../procs.ts";
import type { PlanWindow, PlanWindows } from "./plan-usage-types.ts";

/** The argv the OpenCode CLI answers with the account's Go meters. */
export const OPENCODE_USAGE_ARGS = ["api", "GET", "/api/experimental/usage/limits"];

const OPENCODE_USAGE_MAX_BUFFER = 1_000_000;
/** The CLI's own words for an account with no login to read. */
const NOT_SIGNED_IN = /not (?:logged|signed) in/i;
/** The rolling window's length in whole hours, as the Go plan sets it. */
const ROLLING_HOURS = 5;

/** What the CLI read answered: the meters, no login, or a failed read. */
export type OpenCodeGoUsageRead =
  | { status: "read"; body: unknown }
  | { status: "signed-out" }
  | { status: "error" };

export function readOpenCodeGoUsage(cli: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<OpenCodeGoUsageRead> {
  return new Promise((resolve) => {
    try {
      execCli(cli, OPENCODE_USAGE_ARGS, { env, timeout: timeoutMs, cwd: env.HOME, maxBuffer: OPENCODE_USAGE_MAX_BUFFER },
        (error, stdout, stderr) => {
          if (NOT_SIGNED_IN.test(`${stdout}\n${stderr ?? ""}`)) return resolve({ status: "signed-out" });
          if (error) return resolve({ status: "error" });
          try {
            resolve({ status: "read", body: JSON.parse(stdout) as unknown });
          } catch {
            resolve({ status: "error" });
          }
        });
    } catch {
      resolve({ status: "error" });
    }
  });
}

/** The Go meters as plan windows: the running one, the week's and the
 * month's. The CLI puts them under `go`, newer replies under `data.go`.
 * Null when the reply carries no Go meters (no Go plan on the account). */
export function parseOpenCodeGoUsage(body: unknown): PlanWindows | null {
  const root = asRecord(body);
  const go = asRecord(asRecord(root?.data ?? root)?.go);
  if (!go) return null;
  const meter = (key: string): PlanWindow => {
    const row = asRecord(go[key]);
    const percent = finiteNumber(row?.percent);
    return percent === null ? closedWindow() : openWindow(percent, isoOrNull(row?.resetsAt));
  };
  const rolling = meter("rolling");
  const monthly = meter("monthly");
  return {
    plan: "Go",
    fiveHour: rolling.available ? { ...rolling, hours: ROLLING_HOURS } : rolling,
    weekly: meter("weekly"),
    extra: monthly.available
      ? [{ label: "Monthly", monthly: true, remainingPercent: monthly.remainingPercent ?? 0, usedPercent: monthly.usedPercent ?? 0, resetsAt: monthly.resetsAt }]
      : [],
    models: [],
  };
}

function closedWindow(): PlanWindow {
  return { available: false, remainingPercent: null, usedPercent: null, resetsAt: null };
}

function openWindow(usedPercent: number, resetsAt: string | null): PlanWindow {
  const used = clampPercent(usedPercent);
  return { available: true, usedPercent: used, remainingPercent: clampPercent(100 - used), resetsAt };
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function timeMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.abs(value) >= 1e12 ? value : value * 1000;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return timeMs(Number(trimmed));
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function isoOrNull(value: unknown): string | null {
  const ms = timeMs(value);
  if (ms == null) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}