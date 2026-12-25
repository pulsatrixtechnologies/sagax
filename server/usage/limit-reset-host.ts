// Minimal host for limit-reset automations (port of upstream cbef345cb
// LimitResetClock wiring). Keeps each engine's reset from plan usage and
// from refusals; routines with schedule.type === "limit_reset" get their
// `at` from this clock (engine reset + AFTER_RESET_MS).
//
// #1918: limits belong to the account that pays. The server's own engine
// accounts are the SERVER_LIMIT_SCOPE clock: this computer's logins on a solo
// server, the organization's key (no plan windows, refusals only) on an
// organization server, whose own logins never pay anyone's turns; on an organization server each person whose own
// subscription or key pays their turns has a clock of their own
// (`person:<principalId>`), read from their own sign-in. A refusal is noted
// on the clock of the turn's payer, and a turn that succeeds there clears it.
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

import { AFTER_RESET_MS, isLimitResetSchedule, type EngineLimitsReport, type LimitResetSchedule } from "../../shared/limit-reset.ts";
import type { RoutineSchedule } from "../../shared/routines.ts";
import { reportBackgroundError } from "../background-error.ts";
import type { LimitFailoverHost } from "./limit-failover-host.ts";
import type { LimitFailoverStore } from "./limit-failover.ts";
import { LimitResetClock, type LimitClockOptions } from "./limit-resets.ts";
import { limitResetRunOwed } from "./limit-reset-owed.ts";
import type { PlanAccount, PlanUsageReport } from "./plan-usage.ts";

/** The server's own engine accounts. */
export const SERVER_LIMIT_SCOPE = "server";

/** A hold ended before the reset it named: fresh usage showed the window was
 * emptied, the person chose Try again now, or a turn on that engine worked.
 * Waiting conversations go back at their next turn, on every engine. The
 * order of backups is unchanged; this only ends the wait. */
export function limitHoldRelease(deps: {
  /** How many waiting rows went back. `payer` is whose hold ended. */
  recoverHold: (engine: string, heldUntil: number, payer?: string) => number;
  tick: () => Promise<unknown>;
  report: (error: unknown) => void;
}): (engine: string, heldUntil: number, scope?: string) => void {
  return (engine, heldUntil, scope) => {
    // Match this clock's resumes and failovers first; the tick then takes
    // only what that match made due. The argument is the clock (`server`, or
    // the id after `person:`). Rows store that clock beside the dispatch key.
    const payer = scope === undefined ? undefined : scope.startsWith("person:") ? scope.slice("person:".length) : scope;
    const moved = payer === undefined ? deps.recoverHold(engine, heldUntil) : deps.recoverHold(engine, heldUntil, payer);
    if (moved > 0) void deps.tick().catch(deps.report);
  };
}

export function limitHoldOptions(
  dataDir: string,
  store: Pick<LimitFailoverStore, "recoverHold">,
  failover: Pick<LimitFailoverHost, "tick">,
) {
  return {
    onHoldReleased: limitHoldRelease({
      recoverHold: (engine, heldUntil, payer) => payer === undefined
        ? store.recoverHold(engine, heldUntil)
        : store.recoverHold(engine, heldUntil, payer),
      tick: () => failover.tick(),
      report: reportBackgroundError,
    }),
    // Store the server's holds and each person's holds in separate files.
    holdsFile(scope: string) {
      if (scope === SERVER_LIMIT_SCOPE) return join(dataDir, "limit-holds.json");
      const scopeHash = createHash("sha256").update(scope).digest("hex").slice(0, 16);
      return join(dataDir, `limit-holds-${scopeHash}.json`);
    },
  };
}

type LimitRoutine = { id: string; botId?: string; schedule: RoutineSchedule; enabled?: boolean; nextRunAt?: number | null };

/** What the routes read: one person's limits, each engine from the clock of whoever pays that person's turns on it. */
export interface LimitResetView {
  ensureFresh(maxAgeMs?: number): Promise<void>;
  report(): EngineLimitsReport;
  resetAt(engine: string): number | null;
  /** "Try again now" (upstream #5199): end the engine's limit hold on the clock that pays this person's turns on it. */
  release(engine: string): boolean;
}

export function createLimitResetHost(options: LimitClockOptions & {
  /** Every saved routine that may need retiming. */
  routines: () => ReadonlyArray<LimitRoutine>;
  /** Apply a new schedule.at for a limit_reset routine. */
  retime: (routineId: string, schedule: LimitResetSchedule) => void;
  /** The plan accounts of a scope other than the server's (a person's own sign-ins). Absent: only the server's. */
  scopeAccounts?: (scope: string) => PlanAccount[];
  /** Whose clock a limit_reset routine waits on: the scope that pays its runs on its engine. Absent: the server's. */
  routineScope?: (routine: LimitRoutine, engine: string) => string;
  /** Where a scope's clock keeps its refusals across a restart. Absent: memory only. */
  holdsFile?: (scope: string) => string | undefined;
  /** M-20261126-101: the last usage report shows a plan of this scope's payer spent, which keeps that account out of
   * the modes' picks: the scope's clock reads usage again on its own, as it does while a refusal holds an engine. */
  reportHeld?: (scope: string) => boolean;
  /** A scope's clock just read usage (plan-report-watch.ts notes it as an app's reading of the report is noted). */
  onScopeUsage?: (scope: string, report: PlanUsageReport) => void;
  /** The runs made so far, so a routine still owed the run of a passed reset is not re-timed past it (limit-reset-owed.ts). */
  runs?: () => ReadonlyArray<{ routineId: string; scheduledFor: number }>;
}) {
  const clocks = new Map<string, LimitResetClock>();
  let started = false;
  const scopeOf = (routine: LimitRoutine, engine: string) => options.routineScope?.(routine, engine) ?? SERVER_LIMIT_SCOPE;
  const waitingOn = (routine: LimitRoutine): routine is LimitRoutine & { schedule: LimitResetSchedule } =>
    isLimitResetSchedule(routine.schedule) && routine.enabled !== false;

  function clockFor(scope: string): LimitResetClock {
    const key = scope || SERVER_LIMIT_SCOPE;
    const known = clocks.get(key);
    if (known) return known;
    const clock: LimitResetClock = new LimitResetClock({
      accounts: key === SERVER_LIMIT_SCOPE ? options.accounts : () => options.scopeAccounts?.(key) ?? [],
      loadUsage: options.loadUsage,
      ...(options.describe ? { describe: options.describe } : {}),
      now: options.now,
      ...(options.holdsFile?.(key) ? { file: options.holdsFile(key) } : {}),
      waiting: () => options.reportHeld?.(key) === true || options.routines().some((routine) =>
        waitingOn(routine) && routine.schedule.at === null && scopeOf(routine, routine.schedule.engine) === key),
      ...(options.onScopeUsage ? { onUsage: (report: PlanUsageReport) => options.onScopeUsage?.(key, report) } : {}),
      onHoldReleased: (engine, heldUntil) => options.onHoldReleased?.(engine, heldUntil, key),
      onChange: () => {
        options.onChange?.();
        let runs: ReadonlyArray<{ routineId: string; scheduledFor: number }> | undefined;
        const now = options.now?.() ?? Date.now();
        for (const routine of options.routines()) {
          if (!waitingOn(routine) || scopeOf(routine, routine.schedule.engine) !== key) continue;
          if (limitResetRunOwed(routine, runs ??= options.runs?.() ?? [], now)) continue;
          const reset = clock.resetAt(routine.schedule.engine);
          const at = reset === null ? null : reset + AFTER_RESET_MS;
          if (at !== routine.schedule.at) {
            options.retime(routine.id, { ...routine.schedule, at });
          }
        }
      },
    });
    clocks.set(key, clock);
    if (started) clock.start();
    return clock;
  }

  const clock = clockFor(SERVER_LIMIT_SCOPE);
  return {
    /** The server's own accounts' clock. */
    clock,
    clockFor,
    /** One person's limits: `own` is their own accounts' scope, and `scopeFor(engine)` says whose account pays
     * their turns on that engine (`own`, or the server's). */
    view(own: string, scopeFor: (engine: string) => string): LimitResetView {
      const scopes = () => [...new Set([SERVER_LIMIT_SCOPE, own || SERVER_LIMIT_SCOPE])];
      return {
        async ensureFresh(maxAgeMs) {
          await Promise.all(scopes().map((scope) => clockFor(scope).ensureFresh(maxAgeMs)));
        },
        report() {
          const reports = scopes().map((scope) => ({ scope, report: clockFor(scope).report() }));
          const engines = reports.flatMap(({ scope, report }) =>
            report.engines.filter((limit) => (scopeFor(limit.engine) || SERVER_LIMIT_SCOPE) === scope));
          return { checkedAt: Math.min(...reports.map(({ report }) => report.checkedAt)), engines };
        },
        resetAt(engine) {
          return clockFor(scopeFor(engine) || SERVER_LIMIT_SCOPE).resetAt(engine);
        },
        release(engine) {
          return clockFor(scopeFor(engine) || SERVER_LIMIT_SCOPE).release(engine);
        },
      };
    },
    /** Derive `at` when a limit_reset schedule is saved. */
    fill(schedule: LimitResetSchedule, scope = SERVER_LIMIT_SCOPE): LimitResetSchedule {
      const reset = clockFor(scope).resetAt(schedule.engine);
      return { ...schedule, at: reset === null ? null : reset + AFTER_RESET_MS };
    },
    /** A turn on this engine was refused by the usage limit of the account `scope` names (its payer). */
    noteRefusal(engine: string | undefined, resetsAt: number | undefined, scope = SERVER_LIMIT_SCOPE): void {
      clockFor(scope).noteRefusal(engine, resetsAt);
    },
    /** A turn on this engine succeeded on the account `scope` names: it is not at its limit. */
    noteSuccess(engine: string | undefined, scope = SERVER_LIMIT_SCOPE): void {
      if (!engine) return;
      clocks.get(scope || SERVER_LIMIT_SCOPE)?.noteSuccess(engine);
    },
    /** Account deletion: a person's clock stops and its holds file goes. */
    forgetScope(scope: string): void {
      if (scope === SERVER_LIMIT_SCOPE) return;
      clocks.get(scope)?.stop();
      clocks.delete(scope);
      const file = options.holdsFile?.(scope);
      if (file) rmSync(file, { force: true });
    },
    start(): void {
      started = true;
      for (const each of clocks.values()) each.start();
    },
    stop(): void {
      started = false;
      for (const each of clocks.values()) each.stop();
    },
  };
}

export type LimitResetHost = ReturnType<typeof createLimitResetHost>;
