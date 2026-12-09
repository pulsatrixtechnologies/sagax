import type { RoutineWatchPrecheck } from "../../shared/routine-watch.ts";
import { SANDBOX_CALL_BUDGET_MS } from "../sandbox/user-sandbox-manager.ts";
import { RoutineWatchWakeError } from "./routine-precheck.ts";

export interface WatchExecResult {
  exitCode: number | null;
  stdout: string;
  truncated: boolean;
  timedOut: boolean;
}

export interface WatchRoutine {
  id: string;
  botId: string;
  runAs?: string;
  runOn?: string;
}

/** Where the routine's bot works, as the watch reaches it. */
export type WatchPlace =
  | { kind: "host"; cwd: string }
  | {
      kind: "remote";
      /** A name for the screens and the logs ("Your server environment"). */
      label: string;
      /** Awake without waking it (a peek). */
      awake(): Promise<boolean>;
      /** Start it in the background, for `whenAsleep: wake`; absent: it
       * cannot be started from here (the person's computer). */
      wake?(): void;
      /** For a server environment, start it if needed and report when it can run a command. */
      ensureReady?(): Promise<boolean>;
      exec(command: string, options: { timeoutMs: number; maxOutputBytes: number; signal: AbortSignal }): Promise<WatchExecResult>;
    }
  | { kind: "refuse"; reason: string };

/** The same total wake budget as an unattended sandbox call, including its
 * cluster and the person's environment. The shared wake can finish after this
 * caller gives up; only a wake within budget can start this occurrence's check. */
export async function prepareWatchPlace(locate: () => Promise<WatchPlace> | WatchPlace, watch: RoutineWatchPrecheck) {
  if (watch.source.type === "tool" || watch.whenAsleep !== "wake") return undefined;
  const place = await locate();
  if (place.kind !== "remote" || !place.ensureReady) return { place };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ready = await Promise.race([
    place.ensureReady().catch(() => false),
    new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), SANDBOX_CALL_BUDGET_MS); }),
  ]).finally(() => clearTimeout(timer));
  if (!ready) {
    throw new RoutineWatchWakeError(`${place.label} did not start. The routine will check again at its next scheduled occurrence.`);
  }
  return { place, ready: true as const };
}
