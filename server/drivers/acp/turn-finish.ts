/** ACP turn finish phase: prompt/startup error handling. */
// #6645: an incompatible-history refusal marks the thread for the rebuild, so
// the next send goes on in a fresh session that carries the conversation.
import { killCliTree } from "../../procs.ts";
import { TurnNotStartedError } from "../../contracts.ts";
import { deletePromptSplitReceipt } from "../prompt-split.ts";
import { startupFailureRecoverable } from "./startup-recovery.ts";
import { engineFailureKind, engineFailureMessage } from "../engine-errors.ts";
import { historyRefusedMessage, isIncompatibleHistoryText } from "./incompatible-history.ts";
import { redactSecretsInText } from "../../redact.ts";
import { isAccountError } from "./helpers.ts";
import { LIMIT_WORDS } from "./quiet-status.ts";
import { turnTrace } from "../../turns/turn-trace.ts";
import type { AcpTurnCtx } from "./turn-context.ts";

export async function finishAcpTurnError(ctx: AcpTurnCtx, e: unknown): Promise<void> {
  const {
    support, DRIVER_KIND, turn, turnId, threadId, turnConfig, cwd, spawnEnv, mcpServers,
    sessionKey, cursor, renewedFromChat, launchedThisTurn, reused, latency, controlsHost,
    retiring, retireChild, closeSession, sessions, sessionAllows, emit, base,
    request, initialize, authenticateOnce, sessionInputs, launchSession, settle,
    active, freshNextTurn, threadNotices, startQuietWatch, setAccountModels, asks,
    acknowledge, rejectStartup, startupAck, started,
  } = ctx;
  let session = ctx.session;
  let state = ctx.state;
  let current = ctx.current;
  let cliTurn = ctx.cliTurn;
  let promptTurn = ctx.promptTurn;
  let reportedModel = ctx.reportedModel;
  let variant = ctx.variant;
  let staleProcess = ctx.staleProcess;
  let approvalUnconfirmed = ctx.approvalUnconfirmed;
  let accountModels = ctx.accountModels;
  let models = ctx.models;
  let pendingSplitReceipt = ctx.pendingSplitReceipt;
  let runtimeAcceptsImages = ctx.runtimeAcceptsImages;
  let init = ctx.init;
  let selectedModel = ctx.selectedModel;
  let rebuiltFromReplay = ctx.rebuiltFromReplay;
  void turnConfig; void cwd; void spawnEnv; void mcpServers; void sessionKey; void cursor;
  void renewedFromChat; void launchedThisTurn; void reused; void latency; void controlsHost;
  void retiring; void retireChild; void sessions; void sessionAllows; void request;
  void initialize; void authenticateOnce; void sessionInputs; void launchSession;
  void threadNotices; void startQuietWatch; void startupAck; void started;
  void promptTurn; void reportedModel; void variant; void accountModels; void models;
  void runtimeAcceptsImages; void init; void selectedModel; void rebuiltFromReplay;
  void setAccountModels; void acknowledge;

// A rejected prompt can still have compacted native history. Its
// old receipt must not suppress the next turn's standing rules.
if (pendingSplitReceipt && state.promptSent && state.usageCompacted) {
  deletePromptSplitReceipt(DRIVER_KIND, pendingSplitReceipt.key);
}
if (!state.settled) {
  const message = e instanceof Error ? e.message : String(e);
  // A stop the person asked for is a cancellation, not a failure
  // to leave in the chat: before the prompt ("turn stopped"), or
  // during the handshake, where closing the session rejects the
  // pending request ("session closed").
  // Cancel-timeout owns settle after it awaits the kill (cancelled or stop_failed).
  if (state.cancelling) return;
  if (message === "turn stopped" || state.stopped) {
    settle(threadId, session, true, "cancelled");
    return;
  }
  const code = support.classifyError?.(e) ?? (engineFailureKind(message) === "credits" ? "insufficient_funds" : undefined);
  // Authentication setup is a user action, not a retry. The
  // classifier is preferred; loginNote remains a compatibility
  // fallback for existing ACP supports.
  const needsAuth = code === "invalid_credentials" || code === "inactive_subscription"
    || code === "insufficient_funds" || message === support.loginNote;
  // A key, credit, quota or subscription problem is the account's,
  // not the process's: the child that reported it is healthy, so it
  // stays pooled and the retry after a fix starts warm.
  const accountError = isAccountError(code);
  // The server log keeps the RPC failure itself (its JSON-RPC
  // code, the classified cause, the method and the vendor's
  // words, redacted): a turn that ends in rpc_error must never
  // leave nothing between its [omb-turn] line and the next one.
  const rpcCode = (e as any)?.code;
  console.error(`[acp] ${support.displayName} turn failed: rpc ${typeof rpcCode === "number" || typeof rpcCode === "string" ? rpcCode : "none"}${code ? ` (${code})` : ""}: ${redactSecretsInText(message).slice(0, 400)}`);
  // An unconfirmed approval switch sent no prompt and its process is
  // discarded either way, so a fresh one can take the turn; a prompt the
  // engine says never reached its model may go too (upstream #3752).
  if (turn.startupRecovery && startupFailureRecoverable(e, message, code, { approvalUnconfirmed, promptSent: state.promptSent, promptUnreachedModel: support.promptUnreachedModel?.(e) === true })
      && !needsAuth && !accountError && !state.startupActivity && !state.producedItem && !state.text
      && !state.stopped && !session.closing && !asks.size && !current.runningTools.size) {
    // Quiesce before killing: the child's close event must not
    // publish a terminal completion before the harness can recover.
    state.settled = true;
    current.mcpAbort.abort();
    session.current = null;
    current.stopQuietWatch?.();
    if (current.interruptTimer) clearTimeout(current.interruptTimer);
    closeSession(threadId, "startup-recovery");
    const stopped = await killCliTree(session.child).catch(() => false);
    if (current.interruptTimer) clearTimeout(current.interruptTimer);
    active.delete(threadId);
    if (stopped && !state.stopped) {
      rejectStartup(new TurnNotStartedError(turnId, message, !state.promptSent));
      return;
    }
    acknowledge();
    if (!state.stopped) emit({ ...base(threadId, turnId), type: "runtime.error", message: engineFailureMessage(support.displayName, message) ?? message });
    emit({ ...base(threadId, turnId), type: "turn.completed", ok: state.stopped,
      stopReason: state.stopped ? "cancelled" : "rpc_error", cost: null, ...(!state.promptSent && { promptUnsent: true as const }) });
    return;
  }
  // #6645 (the regression of #5554): the engine refused the session itself —
  // its stored history cannot be replayed on the model the session now runs
  // ("conversation history is incompatible", Grok's wording). The refusal
  // lands on session/prompt, before the model saw anything, so nothing ran:
  // the thread is marked for the rebuild (freshNextTurn, the way a
  // context-full session is) so the NEXT send opens a fresh session on this
  // turn's model carrying the thread's recoveryText (turn-prepare.ts), and
  // the person reads one plain line instead of the raw refusal — never an
  // instruction to start a new session by hand.
  if (isIncompatibleHistoryText(message, DRIVER_KIND) && state.promptSent && !state.stopped
      && !needsAuth && !accountError && session.child.exitCode === null && !session.closing
      && !current.endedToolIds.size && !state.producedItem && !state.text) {
    freshNextTurn.add(threadId);
    // the dead session must not be reopened: the next turn starts fresh
    closeSession(threadId, "incompatible-history");
    console.warn(`[acp] ${support.displayName} refused this session's history on the current model, so the next turn goes on in a fresh session (thread ${threadId})`);
    turnTrace(threadId, "acp-history-refused");
    emit({
      ...base(threadId, turnId),
      type: "runtime.error",
      message: historyRefusedMessage(support.displayName, Boolean(turn.recoveryText?.trim() && turn.recoveryText.trim() !== turn.text.trim())),
    });
    settle(threadId, session, false, "rpc_error");
    return;
  }
  const contextFull = engineFailureKind(message) === "context_full";
  if (contextFull) freshNextTurn.add(threadId);
  // Waited out a usage limit, or the engine gave up on one: another AI can carry on
  // (server/usage/limit-failover-host.ts) via stopReason "quota".
  const usageLimit = (e as any)?.acpUsageLimit === true
    || (code === "quota_or_region_restriction" && LIMIT_WORDS.test(message));
  const limitFacts = usageLimit ? support.limitFacts?.(message, cliTurn.model) : undefined;
  emit({
    ...base(threadId, turnId),
    type: "runtime.error",
    message: (accountError ? support.describeAccountError?.(code, cliTurn.model) : undefined) ?? engineFailureMessage(support.displayName, message) ?? message,
    ...(needsAuth ? { setup: true } : {}), ...((e as any)?.acpPromptStall === true ? { stalled: true } : {}),
    ...(limitFacts?.limit === "model" ? { limitScope: "model" as const } : usageLimit ? { limit: "engine" as const } : {}),
  });
  // Internal RPC failures can leave a live child poisoned just
  // like a silent prompt. Evict before completion listeners can
  // start the next turn. Never replay this accepted prompt: it
  // may already have executed tools. The next explicit turn can
  // resume the recorded session on a fresh process. A context-full
  // failure must not leave the already-full native session pooled
  // either: Retry starts lightened from the chat rebuild.
  if (!needsAuth && !accountError && ((e as any)?.acpPromptStall === true || (e as any)?.acpUsageLimit === true || (e as any)?.acpSessionFailure === true
      || code === "upstream_outage" || contextFull) && session.child.exitCode === null && !session.closing) {
    closeSession(threadId, contextFull ? "context-full" : ((e as any)?.acpPromptStall === true ? "prompt-stall" : "rpc-failure"));
  } else if (needsAuth && support.signInRequest && !session.closing) {
    closeSession(threadId, "sign-in-required");
  } else if (approvalUnconfirmed && session.child.exitCode === null && !session.closing) {
    // Fail closed: the session may still hold a looser mode from
    // an earlier turn. Nothing was prompted; the next turn starts
    // a fresh process, whose session begins in the runtime's own
    // default mode, and applies its mode there.
    closeSession(threadId, "approval-unconfirmed");
  } else if (staleProcess && !state.promptSent && session.child.exitCode === null && !session.closing) {
    closeSession(threadId, "stale-models");
  }
  settle(threadId, session, false, needsAuth ? "auth_required" : contextFull ? "context_full" : usageLimit ? "quota" : "rpc_error");
}

  ctx.session = session;
  ctx.state = state;
  ctx.current = current;
  ctx.cliTurn = cliTurn;
  ctx.promptTurn = promptTurn;
  ctx.reportedModel = reportedModel;
  ctx.variant = variant;
  ctx.staleProcess = staleProcess;
  ctx.approvalUnconfirmed = approvalUnconfirmed;
  ctx.accountModels = accountModels;
  ctx.models = models;
  ctx.pendingSplitReceipt = pendingSplitReceipt;
  ctx.runtimeAcceptsImages = runtimeAcceptsImages;
  ctx.init = init;
  ctx.selectedModel = selectedModel;
  ctx.rebuiltFromReplay = rebuiltFromReplay;
  setAccountModels(accountModels);
}
