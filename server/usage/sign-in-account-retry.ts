import type { LimitFailoverLine } from "../../shared/limit-failover.ts";
import { providerOfModel } from "../../shared/model-provider.ts";
import type { ModelSelection } from "../../shared/wire.ts";
import { isEngineExhaustedRefusal } from "../drivers/openai-chat.ts";
import { classifyRoutineFailure } from "../routines/routine-recovery.ts";
import type { LimitFailoverHostDeps } from "./limit-host-types.ts";
import { creditRefusal, personOwnAccount, type LimitDispatch, type LimitCandidate, type LimitEngine } from "./limit-failover.ts";
import { limitKindOf, type LimitKind } from "./limit-reset-time.ts";

type Refusal = { message: string; resetsAt?: number; scope?: "model" };
type ResetOf = (kind: LimitKind, cause: string | undefined, error: Refusal | undefined) => { resetsAt: number };

export function shouldRetrySignInAccount(dispatch: LimitDispatch, message: string | undefined,
  stopReason: string | null | undefined, error: Refusal | undefined): boolean {
  const verdict = classifyRoutineFailure(message ?? "", { stopReason, limitResetsAt: error?.resetsAt, limitScope: error?.scope });
  if (verdict.kind === "owner" && verdict.cause === "signed_out") return true;
  return Boolean(dispatch.accountRetry && (isEngineExhaustedRefusal(message) ||
    (verdict.kind === "retry" && verdict.cause === "rate_limited") ||
    (verdict.kind === "owner" && (verdict.cause === "usage_limit" || verdict.cause === "credits"))));
}

export function personalProviderAccounts(candidates: LimitCandidate[], from: LimitEngine, accountModel: string,
  personalAccount: (candidate: LimitCandidate) => boolean = personOwnAccount): LimitCandidate[] | null {
  const provider = providerOfModel({ ...from, displayName: from.instanceId }, { id: accountModel });
  if (provider.kind === "computer" || provider.kind === "other") return null;
  return candidates.filter(personalAccount).map((candidate) => {
    const models = candidate.models.filter((id) => providerOfModel({ ...candidate, displayName: candidate.instanceId }, { id }).id === provider.id);
    return { ...candidate, models, defaultModel: models.includes(accountModel) ? accountModel : candidate.defaultModel };
  });
}

function prepareReconnect(deps: LimitFailoverHostDeps, threadId: string, turnId: string | undefined, since: number, onReconnect?: () => void) {
  const line: LimitFailoverLine = { kind: "exhausted", tried: [], cause: "signed_out" };
  const notify = deps.prepareReconnectNotice?.(threadId, line);
  return () => {
    deps.replaceFailure(threadId, turnId, line, since);
    onReconnect?.();
    notify?.();
  };
}

export function createAccountRetries(deps: LimitFailoverHostDeps, settled: (botId: string, threadId: string) => Promise<boolean>,
  track: (work: Promise<unknown>) => void, pick: (threadId: string, dispatch: LimitDispatch, tried: string[]) => Promise<ModelSelection | null>) {
  const retries = new Map<string, () => boolean>();
  return {
    pending: (threadId: string) => retries.get(threadId)?.() === true,
    start(threadId: string, turnId: string | undefined, dispatch: LimitDispatch, onReconnect?: () => void) {
      const request = deps.request(threadId);
      if (request?.stopped || (request?.turnId && turnId && request.turnId !== turnId)) return;
      const reconnect = prepareReconnect(deps, threadId, turnId, dispatch.at, onReconnect);
      // The automatic failover switch cuts every move, including this silent
      // one to another account of the same person (D-20261206-037). Off: the
      // single reconnect line, and the turn stays. On: the silent move stays.
      if (!deps.enabled() || request?.origin?.kind !== "user" || !request.messageId || dispatch.local) {
        reconnect();
        return;
      }
      const { botId, speaker, engine, trigger } = dispatch;
      const messageId = request.messageId;
      const tried = [...(dispatch.accountRetry?.tried ?? []), engine.instanceId];
      const stillCurrent = () => retries.get(threadId) === stillCurrent && deps.request(threadId) === request && !request.stopped;
      retries.set(threadId, stillCurrent);
      track((async () => {
        try {
          if (await settled(botId, threadId)) {
            while (stillCurrent()) {
              const backup = await pick(threadId, dispatch, tried);
              if (!stillCurrent()) return;
              if (!backup) break;
              const accountRetry = { selection: backup, tried: [...tried] };
              try {
                const resent = await deps.resend(botId, threadId, messageId, speaker, trigger, { turnId, accountRetry });
                if (resent) return;
              } catch {
                console.warn(`[limit-failover] ${threadId}: account could not take the turn`);
              }
              tried.push(backup.instanceId);
            }
          }
        } catch {
          console.warn(`[limit-failover] ${threadId}: could not select a personal account`);
        }
        if (stillCurrent()) reconnect();
      })().finally(() => {
        if (retries.get(threadId) !== stillCurrent) return;
        retries.delete(threadId);
        deps.accountRetryFinished?.(botId);
      }));
    },
  };
}

/** #3530: a turn Sagax never saw dispatched (no engine, payer or person
 * known for it) that a usage limit or a used-up credit refused. The
 * runtime error wrote no row for it (it holds the engine), so the one line
 * still says it: nothing is held, since no resend can be sent as its person. */
export function reportUndispatchedRefusal(deps: LimitFailoverHostDeps, resetOf: ResetOf, threadId: string, turnId: string | undefined, cause: string | undefined, stopReason: string | null | undefined,
  error: Refusal | undefined, engine: string | undefined, routine: boolean, onReconnect?: () => void): boolean {
  if (!engine) return false;
  const credits = creditRefusal(error?.message, stopReason, error) || creditRefusal(cause, stopReason, error);
  const verdict = classifyRoutineFailure(cause ?? error?.message ?? "", { stopReason });
  if (verdict.kind === "owner" && verdict.cause === "signed_out") {
    if (routine) return false;
    prepareReconnect(deps, threadId, turnId, deps.now(), onReconnect)();
    return true;
  }
  const kind: LimitKind | null = credits ? "quota" : limitKindOf(cause ?? error?.message, stopReason);
  if (!kind) return false;
  const name = deps.engineName(engine);
  const line: LimitFailoverLine = credits ? { kind: "exhausted", tried: [name], cause: "credits" } : { kind: "exhausted", tried: [name], resetsAt: resetOf(kind, cause, error).resetsAt };
  deps.replaceFailure(threadId, turnId, line, deps.now());
  return true;
}

/** A spent plan window still to reset. An unreadable usage report is unknown. */
export function spentPlanUntil(deps: LimitFailoverHostDeps, payer: string, instanceId: string): number | null {
  try {
    const at = deps.planLimitUntil?.(payer, instanceId);
    return at != null && at > deps.now() ? at : null;
  } catch {
    return null;
  }
}
