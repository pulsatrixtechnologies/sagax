// How a routine run is held when its readiness check is not ok
// (D-20261207-043). A personal usage limit keeps today's wait (one requeue,
// at most 12 h). An organization account holds without that cap and without
// using the run's one automatic retry: a limit stays queued until the reset,
// a sign-out or a disabled holder waits for reconnect. No new queue.
import { ROUTINE_LIMIT_WAIT_MS, type RoutineOwnerNotice } from "./routine-recovery.ts";

export interface ReadinessHoldCheck {
  ok: boolean;
  code?: string;
  line?: string;
  params?: Record<string, string>;
}

export type ReadinessHoldPlan =
  | { action: "limit"; at: number; line: string }
  | { action: "org-limit"; at: number; line: string }
  | { action: "org"; engine: string; line: string }
  | { action: "block"; code: RoutineOwnerNotice["cause"]; line: string };

function noticeCause(code: string): RoutineOwnerNotice["cause"] {
  if (code === "engine_credits") return "credits";
  if (code === "engine_limit") return "usage_limit";
  if (code === "engine_signed_out") return "signed_out";
  if (code === "ready") return "probe_error";
  if (
    code === "engine_org_account" || code === "engine_artifacts" || code === "skill_missing" || code === "flow_plan"
    || code === "mcp_missing" || code === "perspicax_profile" || code === "computer_offline" || code === "trigger_unreachable"
    || code === "probe_error"
  ) return code;
  return "probe_error";
}

/** What the scheduler does with a readiness refusal. `retried` is the run's one automatic second start. */
export function readinessHoldPlan(checks: readonly ReadinessHoldCheck[], target: string, now: number, retried: boolean): ReadinessHoldPlan {
  const blocker = checks.find((check) => !check.ok);
  const code = blocker?.code ?? "ready";
  const line = blocker?.line ?? "";
  const until = code === "engine_limit" && target === "bot" ? Date.parse(blocker?.params?.until ?? "") : NaN;
  const near = Number.isFinite(until) && until > now;
  if (code === "engine_limit" && blocker?.params?.account && near) return { action: "org-limit", at: until + 60_000, line };
  if (near && until - now <= ROUTINE_LIMIT_WAIT_MS && !retried) return { action: "limit", at: until + 60_000, line };
  if (code === "engine_org_account" && target === "bot") return { action: "org", engine: blocker?.params?.engine || "engine", line };
  return { action: "block", code: noticeCause(code), line };
}

/** A sign-out hold for an organization account. The next occurrence does not replace it: one run stands for the firings, and the skip is counted (D-20261207-043). */
export function orgAccountReconnectWait(run: { status: string; readiness?: readonly ReadinessHoldCheck[] }): boolean {
  return run.status === "waiting" && run.readiness?.some((check) => !check.ok && check.code === "engine_org_account") === true;
}

/** A queued hold for an organization account (its limit, or a sign-out that was queued). */
export function orgAccountQueuedHold(run: { readiness?: readonly ReadinessHoldCheck[] }): boolean {
  const check = run.readiness?.find((item) => !item.ok);
  return check?.code === "engine_org_account" || (check?.code === "engine_limit" && Boolean(check.params?.account));
}

/** Pulls a queued organization-account hold forward so the next pass asks again. */
export function pullOrgAccountHold(
  run: { status: string; botId: string; retryAt?: number; attention?: string; error?: string; readiness?: readonly ReadinessHoldCheck[] },
  now: number,
  filter: ReadonlySet<string> | null,
): boolean {
  if (run.status !== "queued" || (run.retryAt ?? 0) <= now || !orgAccountQueuedHold(run)) return false;
  if (filter && !filter.has(run.botId)) return false;
  run.retryAt = now;
  run.attention = "Starting again after the organization account can serve";
  delete run.error;
  return true;
}

/** Queues an organization-account limit without consuming the one automatic retry. */
export function holdOrgLimit(run: { target: string; status: string; retryAt?: number; attention?: string; error?: string }, at: number, attention: string): boolean {
  if (run.target !== "bot") return false;
  run.status = "queued";
  run.retryAt = at;
  run.attention = attention.slice(0, 500);
  delete run.error;
  return true;
}
