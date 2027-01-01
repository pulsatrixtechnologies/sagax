/** ACP sendTurn orchestration (prepare, warm, establish, prompt, finish). */
import { stageAntigravitySkills } from "../antigravity-skills.ts";
import { TurnNotStartedError } from "../../contracts.ts";
import type { SendTurnInput } from "../../contracts.ts";
import { stripLeakedSystemHarnessMessages } from "../../../shared/system-message-guard.ts";
import { ACP_CANCEL_GRACE_MS, promptIdleTimeoutMs } from "./constants.ts";
import { turnSteering } from "./steer.ts";
import type { AcpAskFinish, AcpTurn } from "./types.ts";
import { SessionModelControls } from "./session-model-controls.ts";
import { establishAcpTurn } from "./turn-establish.ts";
import { promptAcpTurn } from "./turn-prompt.ts";
import { finishAcpTurnError } from "./turn-finish.ts";
import { createPrepareTurn } from "./turn-prepare.ts";
import type { AcpTurnCtx } from "./turn-context.ts";
import type { SendTurnDeps } from "./turn-deps.ts";
export type { SendTurnDeps } from "./turn-deps.ts";

export function createSendTurn(deps: SendTurnDeps) {
  const {
    support, DRIVER_KIND,
    sessions, active, freshNextTurn, sessionAllows, threadNotices,
    retiring, retireChild, closeSession, endUncancelled, settle, emit, base,
    startQuietWatch,
  } = deps;
  const prepareAcpTurn = createPrepareTurn(deps);

  return async function sendTurn(turn: SendTurnInput) {
    const prepared = await prepareAcpTurn(turn);
    if (prepared.kind === "early") return prepared.result;
    const {
      turn: preparedTurn, turnId, threadId, turnConfig, cwd, controlsHost, cliTurn,
      callAgentsEnv, spawnEnv, mcpServers, sessionKey, cursor, renewedFromChat,
      launchedThisTurn, reused, latency, session, sessionRef, request, initialize, authenticateOnce,
      sessionInputs, launchSession, approvalGated, env,
    } = prepared;
    turn = preparedTurn;
    void env;

        const state: AcpTurn["state"] = { settled: false, promptSent: false, text: "", producedItem: false, repliedText: false, startupActivity: false, stopped: false, usagePeak: null, usageLast: null, usageCompacted: false };
        let acknowledge = () => {};
        let rejectStartup = (_error: TurnNotStartedError) => {};
        const started = { turnId, ...(reused ? { reused: true } : {}) };
        const startupAck = turn.startupRecovery ? new Promise<{ turnId: string; reused?: boolean }>((resolve, reject) => {
          acknowledge = () => resolve(started);
          rejectStartup = reject;
        }) : null;
        const asks = new Map<string, AcpAskFinish>();
        // What this turn reports and applies. A model fallback (below)
        // replaces both: a saved variant belongs to the model it replaced.
        let reportedModel = turn.model;
        let variant = turn.variant;
        // set below when this process lists fewer models than the catalog
        let staleProcess = false;
        // Set while a sessionScopedApproval support applies this turn's mode.
        // Still set if that throws: the pooled session may be left on an
        // earlier turn's looser mode, so its process must not be reused.
        let approvalUnconfirmed = false;
        // Live model/report targets for SessionModelControls: establish updates
        // these when it applies a fallback so select/receive stay in sync.
        const modelLive = { model: cliTurn.model as string | undefined, reported: reportedModel };
        const modelControls = new SessionModelControls({
          selection: support.selectModel,
          variants: support.modelVariants === true,
          displayName: support.displayName,
          model: () => modelLive.model,
          reportedModel: () => modelLive.reported,
          // A re-established turn replaces the pooled session. These follow the live one.
          state: () => sessionRef.current.sessionConfigResult,
          store: (result) => { sessionRef.current.sessionConfigResult = result; },
          report: (model, variants) => emit({ ...base(threadId, turnId), type: "session.model-variants", model, variants }),
        });
        const receiveModelVariants = (result: any, replace = false) => modelControls.receive(result, replace);

        /** Emit buffered assistant text as its own item, then clear it. */
        const flushAssistantText = () => {
          const raw = state.text;
          state.text = "";
          const text = stripLeakedSystemHarnessMessages(raw);
          if (!text.trim()) return;
          state.producedItem = true;
          state.repliedText = true;
          state.producedReply = true;
          emit({ ...base(threadId, turnId), type: "item.completed", itemType: "assistant_text", text });
        };
        const current: AcpTurn = {
          turnId,
          mcpAbort: new AbortController(),
          turn: cliTurn,
          turnConfig,
          controlsHost,
          ...(approvalGated ? { gatedServers: new Set(mcpServers.map((server: { name: string }) => server.name)) } : {}),
          mountedServers: new Set(mcpServers.map((server: { name: string }) => server.name)),
          state,
          latency,
          acknowledge,
          asks,
          runningTools: new Set(),
          unkeyedToolIds: [],
          endedToolIds: new Set(),
          interruptTimer: null,
          stopQuietWatch: null,
          flushAssistantText,
          receiveModelVariants,
          steering: support.steer && turnSteering(support.steer, {
            open: () => state.promptSent && !state.settled && !state.stopped && !session.closing,
            commands: () => session.commands,
            initializeResult: () => session.initResult,
            env: spawnEnv,
            acceptsImages: () => ctx.runtimeAcceptsImages,
            prompt: (text, images = []) => request("session/prompt", { sessionId: session.sessionId, prompt: [{ type: "text", text }, ...images] }, undefined, undefined, promptIdleTimeoutMs()),
            extension: (method, text) => request(method, { sessionId: session.sessionId, prompt: [{ type: "text", text }] }, 30_000),
          }),
        };

        const stopTurn = () => {
          state.stopped = true;
          current.mcpAbort.abort();
        };
        const interrupt = () => {
          stopTurn();
          if (session.sessionId) {
            session.acp.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: session.sessionId } });
            if (current.interruptTimer) clearTimeout(current.interruptTimer);
            current.interruptTimer = setTimeout(() => {
              // an agent that ignores session/cancel must not stay pooled;
              // await process end so a failed kill is stop_failed, not cancelled
              state.cancelling = true;
              void endUncancelled(threadId, session).then((ended) =>
                settle(threadId, session, ended, ended ? "cancelled" : "stop_failed"));
            }, ACP_CANCEL_GRACE_MS);
            current.interruptTimer.unref?.();
          } else {
            // no native session to cancel — the close handler settles
            closeSession(threadId, "stop");
          }
        };
        active.set(threadId, { stop: () => { stopTurn(); closeSession(threadId, "stop"); }, interrupt, turnId, asks });
        emit({ ...base(threadId, turnId), type: "turn.started" });
        session.current = current;

        const ctx: AcpTurnCtx = {
          support, DRIVER_KIND, turn, turnId, threadId, turnConfig, cwd, spawnEnv, mcpServers,
          sessionKey, cursor, renewedFromChat, launchedThisTurn, reused, latency, controlsHost,
          callAgentsEnv, session, sessionRef, current, state, asks, cliTurn, promptTurn: turn,
          reportedModel, variant, staleProcess: false, approvalUnconfirmed: false,
          accountModels: deps.getAccountModels(), models: deps.getModels(), pendingSplitReceipt: null, runtimeAcceptsImages: false,
          init: null, selectedModel: null, sessionId: "", rebuiltFromReplay: renewedFromChat,
          acknowledge, rejectStartup, startupAck, started, modelControls, modelLive,
          sessions, active, freshNextTurn, sessionAllows, sessionBearers: deps.sessionBearers, threadNotices, retiring, retireChild,
          closeSession, settle, emit, base, startQuietWatch, request, initialize, authenticateOnce,
          sessionInputs, launchSession, setAccountModels: deps.setAccountModels,
        };
        ctx.cliTurn = cliTurn;
        ctx.promptTurn = turn;
        void staleProcess; void approvalUnconfirmed;

        (async () => {
          let unwatch: (() => void) | undefined;
          let staged: Awaited<ReturnType<typeof stageAntigravitySkills>>;
          try {
            if (DRIVER_KIND === "antigravityAgent") {
              staged = await stageAntigravitySkills(turn, cwd);
              if (staged) {
                if (state.stopped || state.settled) return;
                current.stagedSkills = staged;
                ctx.turn = staged.turn;
                ctx.cliTurn = { ...cliTurn, ...staged.turn, model: cliTurn.model };
              }
            }
            await establishAcpTurn(ctx);
            const review = turn.antigravityReview;
            if (review && turn.approvalMode === "auto") {
              // Recheck after setup and after each rule write. If the live
              // downgrade fails, interrupt before leaving Auto unattended.
              let lowering: Promise<void> | undefined;
              const check = () => {
                if (state.settled || state.stopped || lowering || review.allowed()) return;
                lowering = request("session/set_config_option", { sessionId: session.sessionId, configId: "mode", value: "default" }, 5000)
                  .then((reply: any) => {
                    if (reply?.configOptions?.find((o: any) => o.id === "mode")?.currentValue !== "default") throw new Error("Mode not confirmed");
                  }).catch(() => { if (!state.settled && !state.stopped && session.current === current) interrupt(); });
              };
              unwatch = review.watch(check);
              check();
              if (lowering) await lowering;
              if (state.stopped || state.settled) return;
            }
            await promptAcpTurn(ctx);
          } catch (e) {
            await finishAcpTurnError(ctx, e);
          } finally {
            unwatch?.();
            current.stagedSkills = undefined;
            await staged?.close().catch(() => {});
          }
        })();

        return startupAck ?? started;
  }
}
