// @ts-nocheck
/** handleTurnCompleted (#1388). Pure move from server/index.ts bus.subscribe. */
import { takeTurnLean } from "../person-memory/turn-lean.ts";
import { takeParkedFiles } from "./parked-files.ts";
import { setupRecoveryOf } from "./setup-recovered.ts";
import { INCIDENTS_THREAD_TITLE } from "../peers/incidents.ts";
import { isShuttingDown } from "../process/http-shutdown.ts";
import { emptyOkAfterAnnouncement, emptyOkAfterWork } from "../empty-ok-after-work.ts";
import { isEngineEmptyFailure } from "../peers/incidents.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";
import { withBotNotify } from "../../shared/notification.ts";
import { retireSafetyHolds } from "../safety/safety-review.ts";
import { firstSignedOut } from "../engines/engine-refusals.ts";
import { lostEngineAccessCause } from "../engines/lost-engine-access.ts";
import { keyVia } from "../engines/engine-credentials.ts";
import { isPlanAccessRefusal } from "../drivers/engine-errors.ts";
import { driverKeyBacked } from "../config.ts";
import { routineReportsByStreak, routineRunRowInEveryChat } from "../../shared/routine-repeat.ts";
import { wakeTopicOf } from "../routines/routine-run-card.ts";
import { heavyUsage } from "../heavy-team.ts";
import { silentTurnCause } from "../turns/silent-turn.ts";
import { personLanguageCode, personWord } from "../people/person-words.ts";
import { settledTurnSelection } from "../turns/turn-run.ts";
import { settledTurnUsageFields } from "../usage/usage-turn-fields.ts";
import { effectiveCompactPoint, knownContextWindow } from "../context/context-budget.ts";
/** Whether a finished routine run rings "done": a completed result the
 * routine posts, never a quiet one, never one whose items for the person
 * rang "needs you" from its card. #3695, #3990: any other run of a routine
 * (whatever starts it) rings once, with its one summary card, at the run
 * its streak named when it finished (`tellsStreak`, #4050). A run the
 * person started (Run now) rings when it ends, as its card always posts. */
export function routineRunRingsDone(routineRun: any, host: any): boolean {
  if (host.personAttention(routineRun.output)) return false;
  const result = routineRun.status === "completed" && !routineRun.quiet && !routineRun.problems && !routineRun.problemRepeat;
  // #4051: a result's row (a wake's carries `forPerson`), only where every
  // desktop in use draws it (routineRunRowInEveryChat)
  if (result && host.routineEffectivePostResults(routineRun)) {
    const wakeTopic = wakeTopicOf(routineRun);
    return routineRunRowInEveryChat({ kind: "routine.run", routineRun: { status: "completed", wakeTopic, forPerson: wakeTopic && routineRun.proactive ? true : undefined } });
  }
  if (routineReportsByStreak(routineRun)) {
    return routineRun.status === "completed" && Boolean(routineRun.problems) && (host.routines?.tellsPerson?.(routineRun) ?? routineRun.tellsStreak === true);
  }
  const told = routineRun.status === "completed" && !routineRun.quiet && !routineRun.problemRepeat;
  // a run the person started: its card always posts (routineRunRowOutOfChat), so it rings
  if (routineRun.startedBy === "person") return told;
  // a team goal's run follows its routine's choice
  return told && host.routineEffectivePostResults(routineRun);
}

export function handleTurnCompleted(event: any, ctx: any, host: any): void {
  const { deleteAttachment, endedToolOutput } = host;
  const {
    bot, group, speaker, pushMessage, routineRun, completedTurnId,
  } = ctx;
  switch (event.type) {
    case "turn.completed":
    {
      const memoryLean = takeTurnLean(event.threadId);
      // [M-20261210-005] a turn on a model of a computer used no account of its engine: its
      // refusal never holds that account, and its reply never clears that account's refusal
      // #10557: what this turn was sent to (Auto's pick, the photo model), read before a failover replaces it
      const dispatched = host.limitFailover?.dispatchOf?.(event.threadId)?.selection;
      const onComputer = runsOnNoAccount(dispatched?.model ?? bot?.modelSelection.model);
      if (event.ok && bot && !onComputer) {
        const instance = host.registry.get(event.providerInstanceId ?? bot.modelSelection.instanceId);
        const access = host.turnAccessByThread.get(event.threadId);
        if (instance) host.clearEngineRefusal(instance.instanceId, host.refusalAccount(access?.via ?? "server", access?.payerPrincipalId, host.turnSlotFor(bot, instance)));
        // #3551: the account signs in again: its open sign-in cards close on every bot
        if (instance && access?.payerPrincipalId) host.signInCards?.signedIn(access.payerPrincipalId, { instanceId: instance.instanceId });
        // [D-20261211-016] this bot answered on this engine: its lost-access notice is over
        if (instance) host.lostEngineAccess?.botAnswered(bot.id, instance.instanceId, access?.payerPrincipalId?.trim() || host.effectiveBotOwner(bot));
      }

      host.safePoints.clear(event.threadId);
      host.turnReplyRepeats.settle(event.threadId, event.turnId);
      host.autoApprovals.clear(event.threadId);
      host.roleJournal.endTurn(event.threadId);
      // QA 0.8.67 G5: a held card (a role switch, a safety hold) of this
      // turn can no longer be answered for it: retired with the turn, its
      // card marked expired, so the next turn's await never surfaces it.
      retireSafetyHolds(event.threadId, bot?.id ?? speaker?.botId);
      host.appPiecesByThread.delete(event.threadId);
      host.settleWaitingOnPersonChips(event.threadId);
      // A peer-started turn settles as coordination, not as news. What keeps
      // that classification from outliving its turn is the rewrite at
      // dispatch, not this line — releasing it here too is hygiene, so a
      // thread nobody types in again (a deleted bot's) is not held forever.
      const internal = host.isInternalTurn(event.threadId);
      host.clearInternalTurn(event.threadId);
      const reviewAnswer = host.reviewAnswerThreads.delete(event.threadId);
      const { files: generated, strays } = takeParkedFiles(host.turnAttachmentsByTurn, event.threadId, event.turnId);
      if (strays.length) console.warn(`[turn-files] thread=${event.threadId} turn=${event.turnId ?? "none"} took files parked under ${strays.join(", ")}`);
      // A turn that never completed never lands its half-said note: parked
      // audio is deleted when the settle is not ok (person stop, provider
      // failure) rather than posted as if the turn finished (#1742).
      // Generated images keep their long-standing settle-anyway behavior.
      for (const attachment of generated) {
        if (event.ok || attachment.kind !== "audio") continue;
        deleteAttachment(attachment.path);
      }
      const settled = event.ok || !generated.length
        ? generated
        : generated.filter((attachment) => attachment.kind !== "audio");
      if (settled.length) {
        const response = [...host.store.messagesFor(event.threadId)].reverse().find(
          (message) =>
            message.role === "bot" &&
            message.kind === "text" &&
            message.turnId === completedTurnId,
        );
        // A voice note's text is its transcript: the visible caption search,
        // compaction and notifications read (#1740 decision 3).
        const transcript = settled
          .filter((attachment) => attachment.kind === "audio" && attachment.text)
          .map((attachment) => attachment.text!.trim())
          .filter(Boolean)
          .join("\n\n");
        const staged = settled.map((attachment) =>
          attachment.kind === "audio"
            ? { kind: "audio" as const, path: attachment.path, mime: attachment.mime }
            : attachment,
        );
        if (response) {
          host.store.patchMessage(event.threadId, response.id, {
            attachments: [...(response.attachments ?? []), ...staged],
            // The note's text is its transcript and stays visible beside a
            // written epilogue: the wire audio carries no text, so letting
            // the epilogue replace it would erase what was said (#1740
            // decision 3).
            ...(transcript
              ? {
                  text: [response.text?.trim(), host.redactSecretsInText(transcript)]
                    .filter(Boolean)
                    .join("\n\n")
                }
              : {})
          });
        } else {
          // Some turns have no textual epilogue. Keep the attachment as the
          // terminal assistant response instead of inventing model words; a
          // voice note's own text is the visible transcript there.
          pushMessage({
            role: "bot",
            kind: "text",
            text: transcript,
            attachments: staged,
            turnId: completedTurnId
          });
        }
      }
      // A call turn the person cut (a barge-in, cancelledVoiceTurns): what it
      // wrote before the cut stays as written, never as its answer (#4923)
      const cutCallTurn = Boolean(completedTurnId) && host.cancelledVoiceTurns?.get(event.threadId)?.has(completedTurnId) === true;
      if (completedTurnId && !cutCallTurn) {
        const terminal = host.store.markTerminalAssistantMessage(event.threadId, completedTurnId);
        if (terminal) host.store.patchMessage(event.threadId, terminal.id, { turnSucceeded: event.ok, ...(memoryLean ? { memoryLean } : {}) });
        if (bot && event.ok) host.store.suggestTaskLink(bot.id, event.threadId, host.store.activePath(event.threadId)
          .filter((message) => message.role === "bot" && message.kind === "text" && message.turnId === completedTurnId)
          .map((message) => message.text ?? "").join("\n"));
      }
      const reply = host.lastReply.get(event.threadId) ?? "";
      host.lastReply.delete(event.threadId);
      const stoppedTurnId = host.stoppedTurns.get(event.threadId);
      const clientStopped = host.stoppedTurns.has(event.threadId)
        && (stoppedTurnId === undefined || completedTurnId === undefined || stoppedTurnId === completedTurnId);
      host.stoppedTurns.delete(event.threadId);
      // ACP and Pi acknowledge a clean Stop as cancelled, without a text
      // or error row. It must not become an unfinished-turn continuation.
      const stopped = event.stopReason === "interrupted" || event.stopReason === "cancelled" || clientStopped;
      // The turn is over: no call or sub-agent of it can still be at work.
      host.closeCutToolRows(event.threadId, endedToolOutput({ stopped, clientStopped, stopReason: event.stopReason }));
      // Hang up only when the goodbye finished. A failed or interrupted
      // turn drops the request so a later turn does not inherit it.
      host.finishVoiceCallRequestedByBot(event.threadId, host.voiceCallTurnSettle(event, stopped));
      // A run that broke — not one the person stopped, and not a routine's,
      // which reports through its own failure path — is the Primary Bot's to see.
      // A lazy computer-claim rejection already reported its failure and
      // interrupted the turn; Claude settles that interrupt as
      // exit_before_result, not "interrupted", so this generation's marker
      // keeps the same failure from reporting a second incident.
      // A turn parked at the computer ceiling (#1651) settles itself the
      // same way: interrupted for a resume, not broken.
      const lazyClaimAlreadyReported = event.stopReason === "exit_before_result" &&
        host.turnResourceOwners.get(event.threadId)?.lazyClaimFailureReported === true;
      const computerParked = event.stopReason === "exit_before_result" &&
        host.turnResourceOwners.get(event.threadId)?.computerParkedOn !== undefined;
      // A usage limit: another engine continues the turn, or it waits for the
      // reset (server/usage/limit-failover-host.ts); either way no incident.
      // Prefer backup failover over reconnect-wait / usage requeue when a
      // backup exists: pass waiting and queued routine runs too (Claude
      // extra-usage often lands as waiting, never failed).
      const failureCause = host.turnFailureCause(event);
      const verdict = host.readinessFailureClass(failureCause ?? "", { stopReason: event.stopReason });
      const signedOut = verdict?.kind === "owner" && verdict.cause === "signed_out";
      const dispatch = host.limitFailover.dispatchOf?.(event.threadId);
      const accountRetry = dispatch?.accountRetry;
      const usageLimitShaped = Boolean(host.limitKindOf(failureCause, event.stopReason));
      const limitDispatch = !event.ok ? host.limitFailover.dispatchOf?.(event.threadId) : undefined;
      const peerLimit = limitDispatch?.peer === true && !limitDispatch.local;
      const routineForFailover = (() => {
        // A provider refusal now settles as blocked (routine reliability).
        // Keep it on the routine rerun path, never as a direct resend.
        if (signedOut) return routineRun ?? host.routines?.runForThread(event.threadId) ?? null;
        if (!usageLimitShaped) return routineRun && ["failed", "blocked"].includes(routineRun.status) ? routineRun : null;
        const candidate = routineRun ?? host.routines?.runForThread(event.threadId);
        return candidate && ["failed", "blocked", "waiting", "queued"].includes(candidate.status) ? candidate : null;
      })();
      // [D-20261211-016] Snapshot the refused turn before an async retry can
      // change the payer or engine. Only the final reconnect or an unhandled
      // refusal (including a routine) means this bot actually stopped.
      const refused = !event.ok && !stopped && signedOut && bot && !onComputer
        ? host.registry?.get?.(event.providerInstanceId ?? dispatch?.engine.instanceId ?? bot.modelSelection.instanceId) : undefined;
      const access = refused && host.turnAccessByThread?.get(event.threadId);
      const account = refused && host.refusalAccount(access?.via ?? "server", access?.payerPrincipalId, host.turnSlotFor(bot, refused));
      const lost = refused && !bot.hidden && host.lostEngineAccess ? {
        botId: bot.id, engine: refused.instanceId, account,
        person: access?.payerPrincipalId?.trim() || host.effectiveBotOwner(bot),
        cause: lostEngineAccessCause({
          planAccess: isPlanAccessRefusal(failureCause),
          key: driverKeyBacked(host.cfg, refused.driverKind, refused.instanceId) || keyVia(access?.via),
        }),
      } : undefined;
      const onReconnect = lost ? () => host.lostEngineAccess.note({ ...lost, at: Date.now() }) : undefined;
      const limitTaken = !event.ok && !stopped && !lazyClaimAlreadyReported && !computerParked && Boolean(bot) &&
        host.limitFailover.turnFailed({ threadId: event.threadId, turnId: completedTurnId, cause: failureCause, stopReason: event.stopReason,
          routineRun: routineForFailover, onReconnect, engine: event.providerInstanceId ?? bot?.modelSelection.instanceId });
      // #6405: hold the refused account even when another account takes over.
      if (refused) host.noteEngineRefusal({ engine: refused.instanceId, account, cause: "signed_out", at: Date.now() });
      const peerResend = limitTaken && peerLimit && completedTurnId
        ? host.limitFailover.peerResendOf(event.threadId, completedTurnId)
        : undefined;
      // #4878: a caller waiting on this thread (a run_with_engine part, a
      // headless task) keeps waiting: the same work goes on here on the next
      // engine of the chain, never read as this turn's failure.
      if (limitTaken) host.limitTakeovers?.note(event.threadId, completedTurnId);
      // reasoning_only / empty model on a chat turn: one automatic resend of
      // the same user message before an incident (server/empty-response-retry.ts).
      // #5360: an ok turn that already ran tools or announced work, then
      // settled with no final text, is the same empty shape for the person.
      // The failover sends the completion notice when it writes a reconnect line.
      const signInHandled = limitTaken && (signedOut || Boolean(accountRetry));
      const emptyShape = {
        ok: event.ok,
        stopped,
        reply,
        silent: host.silentReplyThreads?.has(event.threadId) === true,
        turnId: completedTurnId,
        rows: host.store.messagesFor(event.threadId),
      };
      const emptyAfterWork = emptyOkAfterWork(emptyShape);
      const emptyAfterAnnounce = emptyOkAfterAnnouncement(emptyShape);
      if (emptyAfterWork || emptyAfterAnnounce) {
        console.warn(`[empty-turn] ${event.threadId}: settled ok with no final reply after ${emptyAfterWork ? "tools" : "an announcement"} (#5360)`);
      }
      const emptyDetail = failureCause ?? event.stopReason ?? (emptyAfterWork ? "empty_turn" : undefined);
      const request = bot ? host.directRequestOwners.get(event.threadId) : undefined;
      const messageId = request?.messageId;
      // Reserve a single continuation before the empty-response resend can
      // replay the request. The ordinary silent-turn check below also knows
      // about reaction-only replies and attachments.
      const localModel = request?.localModel === true || dispatch?.local === true;
      let resumeLocal: ((current: boolean) => void) | undefined;
      const tryLocalRetry = (emptyAnswer: boolean) => localModel && bot && messageId && !request.stopped &&
        request.origin?.kind === "user" && !internal && !routineRun && !host.routines?.runForThread(event.threadId) &&
        !limitTaken && !accountRetry && !signedOut && !lazyClaimAlreadyReported && !computerParked && !emptyShape.silent &&
        !cutCallTurn && !event.denials?.length && !event.refusedAfterReply &&
        host.scheduleUnfinishedTurn(bot.id, event.threadId, completedTurnId, {
          afterSettlement: (resume: (current: boolean) => void) => { resumeLocal = resume; },
          onNotStarted: () => {
            if (host.store.botByThread(event.threadId)?.id === bot.id) reportFailure();
          },
          checkLocal: true, messageId, localModel, actionNudged: event.actionNudged, answerFailure: event.answerFailure,
          emptyAnswer, personTurn: true, ok: event.ok, stopped, failureCause, stopReason: event.stopReason,
        }) === true;
      let localRetry = tryLocalRetry(emptyAfterWork);
      // Only reserve a retry and suppress the outcome if the turn has a message to resend.
      const emptyRetried = !localRetry && bot && messageId && !request.stopped && request.origin?.kind === "user" && host.shouldEmptyResponseRetry({
        ok: emptyAfterWork ? false : event.ok,
        stopped,
        limitTaken: limitTaken || Boolean(accountRetry),
        alreadyReported: lazyClaimAlreadyReported || computerParked,
        isRoutine: Boolean(host.routines?.runForThread(event.threadId) || routineRun),
        empty: emptyAfterWork || isEngineEmptyFailure(emptyDetail),
        detail: emptyDetail,
        take: () => host.emptyResponseRetry.take(event.threadId),
      });
      if (emptyRetried) {
        host.resendUserMessage(bot.id, event.threadId, messageId, host.turnSpeakers.get(event.threadId), "empty-response-retry");
      } else if (event.ok && !emptyAfterWork) {
        host.emptyResponseRetry.clear(event.threadId);
        host.signInRefusalResent.delete(event.threadId);
      }
      // #2057: a sign-in refusal held for its renew reports when it settles.
      const signInHeld = host.signInRefusalHeld.delete(event.threadId);
      // shared/failure-dedup.ts: one error per bot and cause, so a refused turn
      // whose row is already standing in the conversation wrote none
      // (runtime-lifecycle.ts). The row still there is this turn's report (the
      // maintainer, 2026-10-27): M-20261129-059 gives it no second one, and the
      // turn stays the quiet failure the person already read.
      const failureAlreadyShown = Boolean(!event.ok && bot && failureCause &&
        host.repeatsShownFailure(host.store.messagesFor(event.threadId), {
          role: "bot", kind: "activity", tool: host.failedTurnTool(failureCause),
        }, bot.id));
      // #3315: one incident per bot for this stretch of refused access.
      const signedOutAgain = Boolean(refused && !limitTaken && !firstSignedOut(refused.instanceId, account, `incident:${bot.id}`));
      if (!limitTaken) onReconnect?.();
      const handedOff = limitTaken && !peerResend;
      const broken = !event.ok && !stopped && !handedOff && !emptyRetried && !signInHeld && !signedOutAgain &&
        !lazyClaimAlreadyReported && !computerParked && !host.routines?.runForThread(event.threadId)
        ? bot ?? (speaker ? host.store.bot(speaker.botId) : undefined)
        : undefined;
      let silentCause: string | null = null;
      // M-20261129-059: a direct turn that ended with nothing in its
      // conversation saying what happened says why in a failed-turn row
      // (server/turns/silent-turn.ts), never an empty answer.
      if (bot) {
        const routineTurn = Boolean(routineRun || host.routines?.runForThread(event.threadId));
        silentCause = silentTurnCause({
          ok: event.ok,
          stopped: stopped || cutCallTurn,
          rows: host.store.messagesFor(event.threadId),
          handedOn: handedOff || emptyRetried || signInHeld || lazyClaimAlreadyReported || computerParked || failureAlreadyShown ||
            emptyAfterWork || emptyAfterAnnounce || routineTurn || isShuttingDown() ||
            host.computerSelectionTurns?.get(event.threadId)?.selected === true ||
            Boolean(host.turnStops?.read(event.threadId, completedTurnId)?.handoffPath) ||
            // an engine may answer a teammate or a call with nothing on purpose
            (event.ok && (internal || host.directRequestOwners.get(event.threadId)?.voiceCall === true)),
          harnessCause: host.turnStops?.read(event.threadId, completedTurnId)?.cause,
          failureCause,
          replyIncomplete: peerLimit && usageLimitShaped,
          engine: event.providerInstanceId ?? bot.modelSelection?.instanceId,
          // its own reaction on the person's message is the answer (reactions),
          // when this turn put it there. A refused sign-in is not a message-bar
          // line: the chat's reconnect line, when one was written, is the report.
          botId: bot.id,
          turnStartedAt: host.turnStartedAt?.get(event.threadId),
          placedReaction: host.placedBotReactions?.get(`${event.threadId}:${bot.id}`),
        });
      }
      if (!localRetry && silentCause && event.ok && !reply.trim() && tryLocalRetry(true)) {
        localRetry = true;
      }
      const reportFailure = () => {
        if (((emptyAfterWork && !emptyRetried) || emptyAfterAnnounce) && bot && !routineRun && !host.routines?.runForThread(event.threadId)) {
          const language = personLanguageCode(host.languageOfPerson?.(host.effectiveBotOwner?.(bot) ?? host.recordedBotOwner?.(bot)));
          host.store.appendMessage(event.threadId, {
            role: "bot", kind: "text",
            text: personWord(language, "chat.emptyOk.continue"),
            turnId: completedTurnId,
          });
        }
        if (broken) host.reportIncident({ kind: "failed", bot: broken, threadId: event.threadId, detail: failureCause ?? "the run ended without a result" });
        if (!silentCause) return;
        console.warn(`[silent-turn] ${event.threadId}: its failed-turn row says: ${silentCause.slice(0, 160)}`);
        host.store.appendMessage(event.threadId, { role: "bot", kind: "activity", tool: host.failedTurnTool(silentCause), ...(completedTurnId ? { turnId: completedTurnId } : {}) });
      };
      if (peerResend) {
        // Candidate lookup and dispatch can both fail. Give the refused turn
        // its usual failure report if no backup actually takes it.
        void peerResend.then((sent: boolean) => {
          if (!sent && host.store.botByThread(event.threadId)?.id === bot.id) reportFailure();
        }).catch(host.reportBackgroundError);
      } else if (!localRetry) reportFailure();
      const lastReported = host.turnUsage.get(event.threadId);
      host.turnUsage.delete(event.threadId);
      const lastContext = host.turnContext.get(event.threadId);
      host.turnContext.delete(event.threadId);
      // group turns run on the room's thread — the speaking bot's task
      // tally is not the right home for a shared room's spend, so only
      // 1:1 task turns are tallied for now.
      const reconnecting = !event.ok && !stopped && !onComputer && (signInHeld || signedOut || signInHandled);
      // #10557: a dispatch is already gone here on a turn that succeeded
      // (limitFailover.turnSucceeded clears it before this handler reads it), so a
      // direct turn falls back to the selection its own turn started on: the
      // conversation's model, Auto's pick or the photo model, whichever ran it. When the
      // engine moved this turn to another model, that model answered it.
      const started = speaker ? speaker.selection : dispatched
        ? (!event.providerInstanceId || dispatched.instanceId === event.providerInstanceId ? dispatched : undefined)
        : host.directTurnBots.get(event.threadId)?.modelSelection;
      const ran = settledTurnSelection(host.modelFallbackByThread.get(event.threadId),
        { turnId: event.turnId, providerInstanceId: event.providerInstanceId, succeeded: event.ok && !stopped }, started);
      settleTurnTask(event, ctx, host, { ran, internal, reviewAnswer, reply, clientStopped, stopped, lastReported, lastContext, failureCause,
        localModel, localRetry, resumeLocal, reconnecting, signInHandled: signInHandled || signInHeld });
      if (speaker) {
        host.releaseTurnResources(host.turnResourceOwners.get(event.threadId));
        host.groupSpeakers.delete(event.threadId);
        const remaining = group ? host.activeGroupSpeaker(group.id) : undefined;
        if (group) host.store.patchGroup(group.id, { busyBotId: remaining?.botId ?? null, unread: true });
        const speakingBot = host.store.bot(speaker.botId);
        if (speakingBot?.busy) {
          host.store.setActivity(speakingBot.id, "idle");
          host.retryDelegationsWaitingOn(speakingBot.id);
        }
      }
      // A delegated turn's terminal state belongs in the A⇄B channel:
      // the request was mirrored there when the delegation drained, and a
      // channel that only ever shows requests is half a record. Mirror the
      // reply on success; mirror a failed/stopped terminal chip otherwise.
      // Either one carries the note on approvals nobody answered: a failed
      // turn's requester reads only its failure.
      const settleDelegation = () => {
        host.settleParallelTask(event.threadId, { ok: event.ok, reply, why: event.stopReason ?? undefined });
        // A shutdown interrupt belongs to the resumed part at next boot.
        if (!event.ok && !clientStopped && isShuttingDown()) return;
        const failure = !event.ok && host.delegationWatch.has(event.threadId)
          ? `Delegated turn did not finish \u2014 ${host.stoppedTurnText(event.threadId, completedTurnId, undefined, event.stopReason)}`
          : "Delegated turn did not finish";
        host.finalizeDelegationWatch(event.threadId, event.ok,
          host.unansweredApprovals.annotate(event.threadId, event.turnId, reply, event.ok),
          host.unansweredApprovals.annotate(event.threadId, event.turnId, failure, false));
      };
      settleDelegation();
      // group busy/unread settle in the group turn engine, which knows
      // whether more member turns are queued behind this one
      break;
    }
  }
}

/** The settle of the turn's task: a bot's direct turn, or a room's
 * speaking member. Split out of handleTurnCompleted (#1383). */
function settleTurnTask(event: any, ctx: any, host: any, turn: any): void {
  const { DATA_DIR, deliverableNotification, flushUsageLedger } = host;
  const { bot, group, speaker, routineRun, completedTurnId } = ctx;
  const { ran, internal, reviewAnswer, reply, clientStopped, stopped, lastReported, lastContext } = turn;
  if (bot) {
    const resourceOwner = host.turnResourceOwners.get(event.threadId);
    const generation = host.directTurnGenerationByThread.get(event.threadId);
    // Read now: saved steps forget a turn they answered with no engine call once this event has been handled.
    const replayed = host.savedSteps?.dispatch?.answering?.(event) === true;
    // A person waits on this turn in the chat (server/turns/unfinished-turn.ts):
    // read now, settleTrackedRequest forgets the request below.
    const personTurn = !internal && !routineRun && !host.routines?.runForThread(event.threadId) &&
      host.directRequestOwners.get(event.threadId)?.origin?.kind === "user";
    const waitingForSignIn = personTurn && turn.reconnecting;
    // #3719: the person wrote this request's line here, so its end answers them
    // (the only "done" that may interrupt: server/notify.ts notificationInterrupts)
    const answersPersonLine = personTurn && host.directRequestOwners.get(event.threadId)?.personLine === true;
    const isCurrent = () => host.directTurnGenerationByThread.get(event.threadId) === generation &&
      Boolean(host.store.taskByThread(bot.id, event.threadId));
    const settleDirectTurn = (resumeQueued = false) => {
      // Resource claims can outlive a deleted thread, but a stale capture
      // must never release a replacement generation's VM or busy state.
      const ownsResources = resourceOwner &&
        host.turnResourceOwners.get(event.threadId)?.generation === resourceOwner.generation;
      if (ownsResources) {
        host.vpsThreadEnded(bot.id, event.threadId);
        host.releaseLocalVmThread(event.threadId);
      }
      host.releaseTurnResources(resourceOwner);
      if (!isCurrent()) {
        turn.resumeLocal?.(false);
        return;
      }
      // A barge-in's lines wait in the queue for the one turn that answers
      // them (#6627). The drain that ran when the cut turn completed still
      // found the queue held behind the stop's mark; clear the mark and
      // drain again here so those lines start at once instead of going
      // unanswered until the mark's 30 s timer expires. A newer turn that
      // already runs settles with its own completion, and its bus drain
      // finds its queue by then.
      host.clearThreadStopping(event.threadId);
      if (resumeQueued) host.drainQueuedSends();
      host.scheduleVoiceCallWatchdog(bot.id, event.threadId);
      host.scheduleSoloGoalRound(bot.id, event.threadId, { ok: event.ok, stopped: clientStopped });
      if (!turn.signInHandled && !waitingForSignIn) {
        host.scheduleFinishUntilRound(bot.id, event.threadId, { ok: event.ok, stopped: clientStopped });
        // The turn's failure cause (turnFailureCause, read above) and stop
        // token: a not ok turn is continued as a tool failure only when its
        // last tool failed and nothing else stopped it (server/turns/unfinished-turn.ts).
        if (!turn.localRetry) host.scheduleUnfinishedTurn(bot.id, event.threadId, completedTurnId, { ok: event.ok, stopped, personTurn, localModel: turn.localModel, actionNudged: event.actionNudged, failureCause: turn.failureCause, stopReason: event.stopReason });
      }
      // An engine that answered clears the bot's older "needs setup" marks on it, before the settle drops this turn's start.
      if (event.ok) setupRecoveryOf(host.store).succeeded(bot.id, event.threadId, { replayed, stopped, isEngine: (id) => Boolean(host.registry?.get?.(id)) });
      if (waitingForSignIn || host.store.taskByThread(bot.id, event.threadId)?.activity !== "dead") {
        const waiting = (waitingForSignIn && resourceOwner?.computerParkedOn === undefined) ||
          (event.ok && !stopped && host.openQuestionCard(event.threadId));
        host.store.setTaskActivity(bot.id, event.threadId, waiting ? "waiting-on-you" : resourceOwner?.computerParkedOn !== undefined ? "parked.computer" : "idle",
          waiting ? { settledQuestion: true } : undefined);
      }
      host.directTurnBots.delete(event.threadId);
      // Arm the reserved retry only after the folder diff and final screen
      // capture have finished and this turn has released the thread.
      turn.resumeLocal?.(true);
      if (host.continueComputerSelection(event.threadId, generation, event.ok)) return;
      // Ordinary completion still drains from the existing bus subscribers.
      // An asynchronous screenshot finishes after those subscribers ran.
      if (resumeQueued) {
        host.retryDelegationsWaitingOn(bot.id);
        host.drainQueuedSends();
        host.drainComputerResumes();
        host.drainSecretResumes();
        host.drainTeamSetupResumes();
        host.drainDelegationWakes();
      }
      host.settleTrackedRequest(event.threadId);
    };
    // bank what this turn spent before the bot broadcast carries the
    // task list to every window. The driver's own per-turn figure
    // (turn.completed.usage) is authoritative; a driver that only
    // streams the running indicator falls back to its last value.
    const tokens = event.usage ?? lastReported;
    // the context figure: what the last model call's prompt held, with the window from the driver or, failing that,
    // the size the bot chose, the engine's catalog, then the model's name
    const contextSelection = ran ?? host.store.taskByThread(bot.id, event.threadId)?.modelSelection ?? bot.modelSelection;
    const contextModel = contextSelection.model;
    const contextEngine = host.registry.get(contextSelection.instanceId);
    const promptBytes = host.turnPromptBytes.get(event.threadId);
    const promptSize = promptBytes ? promptBytes.stable + promptBytes.volatile : 0;
    const buckets = host.turnContextBuckets.get(event.threadId);
    // #10414: the conversation's fold point ("Auto"'s value), banked with the reading
    const contextWindow = lastContext?.window ?? (contextEngine && host.turnContextWindow(bot, contextEngine, contextModel))
      ?? knownContextWindow(contextModel, contextEngine?.models);
    const compactPoint = effectiveCompactPoint({
      botCompactAt: bot.compactAt, serverCompactAt: host.cfg.context?.compactAt,
      driverKind: host.registry.get((host.directTurnBots.get(event.threadId)?.modelSelection ?? bot.modelSelection).instanceId)?.driverKind ?? "",
      window: contextWindow,
    });
    // #5089: a Heavy turn's experts spent too: their cost reads in this turn's usage
    const heavy = heavyUsage.take(event.threadId);
    const plus = (own: number | undefined, extra: number | undefined) => (heavy ? (own ?? 0) + (extra ?? 0) : own);
    host.store.addTaskUsage(bot.id, event.threadId, {
      input: plus(tokens?.input, heavy?.input),
      output: plus(tokens?.output, heavy?.output),
      cachedInput: plus(tokens?.cachedInput, heavy?.cachedInput),
      costUsd: heavy?.costUsd != null ? (event.cost ?? 0) + heavy.costUsd : event.cost ?? null,
      context: {
        tokens: lastContext?.tokens,
        window: contextWindow,
        ...(promptSize > 0 ? { promptBytes: promptSize } : {}),
        ...(buckets ? { buckets } : {}),
        ...(compactPoint ? { compactAt: compactPoint } : {})
      }
    });
    // and write the same figures to the month's ledger, which outlives
    // the task and answers "what did we spend, by whom" for a period
    const settledTask = host.store.taskByThread(bot.id, event.threadId);
    const selection = settledTask?.modelSelection ?? bot.modelSelection;
    // A provider that omitted a context measurement must not reuse a
    // stale reading from a different model or a pre-compaction session.
    const measuredSelection = host.directTurnBots.get(event.threadId)?.modelSelection ?? selection;
    host.store.patchTask(bot.id, event.threadId, { lastContextModel: Number.isFinite(lastContext?.tokens) && (lastContext?.tokens ?? 0) > 0
      ? `${measuredSelection.instanceId}:${measuredSelection.model}` : undefined });
    host.turnPromptBytes.delete(event.threadId);
    host.turnContextBuckets.delete(event.threadId);
    const booked = ran ?? selection;
    host.bookTurnUsage({
      botId: bot.id,
      botName: bot.name,
      threadId: event.threadId,
      instanceId: booked.instanceId,
      driverKind: host.registry.get(booked.instanceId)?.driverKind ?? "unknown",
      model: booked.model,
      ...(event.models?.length ? { models: event.models } : {}),
      input: tokens?.input ?? 0,
      output: tokens?.output ?? 0,
      ...(typeof tokens?.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}),
      ...(promptBytes ? { promptBytes } : {}),
      costUsd: event.cost ?? null,
      ...host.turnDuration(event.threadId),
      ...settledTurnUsageFields({ threadId: event.threadId, ok: event.ok, stopped, failureCause: turn.failureCause, stopReason: event.stopReason, firstResponseMs: host.turnCounters?.(event.threadId)?.firstResponseMs, routine: Boolean(routineRun) }),
      trigger: routineRun
        ? { kind: "routine", routineId: routineRun.routineId, label: routineRun.routineName, ...(routineRun.runAs ? { runAsPrincipalId: routineRun.runAs } : {}) }
        : internal
          ? { kind: "bot", ...(settledTask?.openedBy?.botId ? { botId: settledTask.openedBy.botId } : {}) }
          : host.turnTriggers.get(event.threadId) ?? { kind: "owner" }
    });
    noteLearnedTurn(host, event, { botId: bot.id, instanceId: selection.instanceId, model: selection.model }, tokens, stopped, turn.failureCause);
    const digestSettled = completedTurnId && !turn.signInHandled && !waitingForSignIn ? host.scheduleTurnDigest({
        botId: bot.id,
        botName: bot.name,
        threadId: event.threadId,
        turnId: completedTurnId,
        succeeded: event.ok,
        driverKind: host.registry.get(selection.instanceId)?.driverKind,
        instanceId: selection.instanceId,
        reply,
        isCurrent,
        ...(tokens ? { usage: { input: tokens.input ?? 0, output: tokens.output ?? 0, ...(typeof tokens.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}), costUsd: event.cost ?? null } } : {})
      }) : Promise.resolve();
    if (resourceOwner) host.settlingResourceOwners.set(resourceOwner.threadId, resourceOwner.generation);
    host.liveTurnByThread.delete(event.threadId);
    // #3514: the cards this turn posted no longer have a running turn
    host.postedCardTurns?.turnEnded(event.threadId);
    // The bot chose to settle this reply without alerting anyone
    // (set_reply_notify, send_to_bot notify false): its message and
    // unread stay, its notification and push do not ring. Read once.
    // #2695: FYI (set_reply_notify fyi) is quiet now and waits for the brief
    const replyFyi = host.fyiReplyThreads?.delete(event.threadId) === true;
    const replySilent = host.silentReplyThreads?.delete(event.threadId) === true;
    const replyAlerts: boolean | "fyi" = replyFyi ? "fyi" : !replySilent;
    // A Team incidents report (server/peers/incidents.ts): the Primary Bot
    // worked in its "Team incidents" thread, beside its conversation;
    // what it has to say arrives as its own message in the person's one
    // conversation with it (2026-10-28, the reference design: one
    // transcript per bot), with the link to the thread it worked in.
    const incidentsReport = reply && settledTask?.openedBy?.botId === bot.id && settledTask.title === INCIDENTS_THREAD_TITLE
      ? host.conversationOrStart(bot, host.privateThreads() ? host.effectiveBotOwner(bot) : undefined) : undefined;
    const incidentsCopied = Boolean(incidentsReport && incidentsReport !== event.threadId);
    if (incidentsCopied) {
      host.botmailConfined.shownFor(event.threadId, () => host.store.appendMessage(incidentsReport!, {
        role: "bot", kind: "text", text: reply,
        threadRef: { botId: bot.id, threadId: event.threadId, title: settledTask!.title }
      }));
      host.store.patchTask(bot.id, incidentsReport!, { unread: true });
      // The copy lands in the conversation, but its push follows the
      // turn's own rule: a quiet turn (turnAnswers: only reports that
      // waited, about failures that already buzzed the person) rings
      // nothing here either. notify() checks quietTurnThreads by the
      // notice's thread, and this one names the conversation.
      if (!host.computerSelectionTurns.get(event.threadId)?.selected && !host.quietTurnThreads.has(event.threadId)) {
        host.notify(withBotNotify(deliverableNotification("done", bot, incidentsReport!, reply, { avatarUrl: bot.avatarUrl }), replyAlerts));
      }
    }
    // 2026-11-05: a result that needs the person reaches the person,
    // whatever thread it came from (server/turns/person-attention-relay.ts):
    // a hand-off, a thread another bot opened, a routine run's task the
    // run no longer reports from. Never from the person's own conversation.
    try {
      const attentionInput = { bot, threadId: event.threadId, turnId: completedTurnId, ok: event.ok, stopped, runTurn: Boolean(routineRun) };
      let attention: { posted: boolean; peer?: unknown } | undefined;
      // what a confined turn leaves in the person's conversation is a confined turn's there too (botmailConfined.ts)
      const relayed = host.botmailConfined.shownFor(event.threadId, () => relayFinishedTurn({
        attention: () => (attention = host.relayPersonAttention(attentionInput, host.personAttentionDeps)),
        lateRun: () => host.mirrorLateRunReply(attentionInput, host.personAttentionDeps),
        // #3148: a turn the shutdown cut resumes at the next start; no
        // "did not finish (error)" trace in the chat for the restart.
        background: () => (!event.ok || stopped) && isShuttingDown() ? false : host.mirrorBackgroundReply(attentionInput, host.personAttentionDeps),
      }, incidentsCopied));
      // #4238: a teammate's request ends with its outcome for the person
      // (server/turns/peer-outcome-relay.ts): the items the bot raised
      // itself, never what its words seem to say [D-20261211-016]
      if (host.settlePeerOutcome && host.peerOutcomeDeps && !isShuttingDown()) {
        // what the attention relay carried is this outcome's items, recorded
        // once; a person who muted these cards gets none raised either
        host.botmailConfined.shownFor(event.threadId, () => host.settlePeerOutcome({
          ...attentionInput,
          ...(attention?.posted ? { carried: attention.peer ?? { keyed: [] } } : {}),
          ...(relayed === "muted" ? { muted: true } : {}),
        }, host.peerOutcomeDeps));
      }
    } catch (error) {
      console.error(`[attention] not relayed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
    }
    const routineReportThread = routineRun ? host.routineSourceThread(routineRun) : null;
    // A routine's result belongs to its reporting thread's unread state.
    // Its internal execution should not light up the sidebar as well.
    // Neither should a peer's hop: the exchange is already recorded in the
    // pair channel and chipped into both threads, which is the whole of
    // what the person needs to be able to find it.
    // A person's own job's review answer is the exception: news like a reply.
    // A Team incidents report was copied into the conversation above: that
    // copy carries the unread. Marking the incidents thread too would keep
    // the bot's sidebar dot on forever with threads hidden (#1770).
    if (!routineReportThread && (!internal || reviewAnswer) && !incidentsCopied) host.store.patchTask(bot.id, event.threadId, { unread: true });
    // A failed peer turn stays a chip too. The bot that delegated is woken
    // with the failure and answers the person in its own thread — buzzing
    // here as well would ring twice for one piece of news.
    // A routine run with nothing to report, or one whose routine does not
    // post results to the conversation, rings nothing (2026-10-22).
    // A Team incidents report rang once above, on the conversation it was
    // copied to: one piece of news, one push.
    // A report with items for the person rang "needs you" from its card
    // (syncRoutineRunToSource): one piece of news, one push.
    // #3479: the same problem as the previous run was said by its first run.
    if (!turn.signInHandled && !waitingForSignIn && (!routineRun || routineRunRingsDone(routineRun, host)) && !internal && !incidentsCopied && !host.computerSelectionTurns.get(event.threadId)?.selected) {
      // the frame carries the bot's avatar so every desktop client can
      // show the notification under that bot's own face
      const completionDetail = routineRun
        ? reply || routineRun.output || routineRun.routineName
        : reply;
      const notificationBot = (routineRun && host.routineSourceOwner(routineRun)?.bot) || bot;
      host.notify(withBotNotify(deliverableNotification("done", notificationBot, routineReportThread ?? event.threadId, completionDetail, {
        avatarUrl: notificationBot.avatarUrl,
        ...(routineRun && routineRun.status === "completed" ? { routineRunId: routineRun.id, routineName: routineRun.routineName } : {}),
        ...(answersPersonLine ? { personTurn: true } : {})
      }), replyAlerts));
    }
    // The last frame of a session that used a screen joins the chat once
    // (#9883): whole when the person asked to see the screen
    // (shared/requested-views.ts), else as one compact row. A turn parked for
    // a sign-in has not finished.
    const screenPoller = host.screenPollers.get(event.threadId);
    const screenAsked = Boolean(screenPoller) && host.askedForView(host.latestPersonText(event.threadId), "screen");
    if (screenAsked || (screenPoller?.touched && !turn.signInHandled && !waitingForSignIn)) {
      // One fresh capture first, so the frame shows the turn's END state
      // (the final tool's poke may still be in flight).
      //
      // Keep the thread busy until its bounded final capture releases
      // the screen: an accepted follow-up must not take the desktop
      // before the END-state frame is captured.
      const settleLeafId = host.store.activePath(event.threadId).at(-1)?.id;
      let timeout: ReturnType<typeof setTimeout>;
      const screenSettled = Promise.race([
        host.finalScreenFrame(bot.id, event.threadId, screenAsked),
        new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), host.SCREEN_SETTLE_TIMEOUT_MS); }),
      ]).then((frame) => {
        if (frame && isCurrent()) {
          if (frame.replaces) host.store.removeMessage(event.threadId, frame.replaces);
          host.store.insertMessageAfter(event.threadId, settleLeafId, { role: "bot", kind: "screen", ...(screenAsked ? { requested: true } : { finalCapture: true }), png: frame.png, mime: frame.mime });
        }
      }).catch(host.reportBackgroundError).finally(() => {
        clearTimeout(timeout);
      });
      void Promise.all([screenSettled, digestSettled]).finally(() => settleDirectTurn(true));
    } else {
      // No closing frame: the poller ends with its turn. One left behind kept
      // that turn's capture guard, so the next turn pictured nothing (#9883).
      if (screenPoller) host.stopScreenPoller(bot.id, event.threadId);
      void digestSettled.finally(() => settleDirectTurn(true));
    }
  } else if (group && speaker) {
    // Room/goal turns run on a shared thread, but their spend still counts
    // against the workspace cap and the ledger. Book it under the speaker.
    const tokens = event.usage ?? lastReported;
    const speakingBot = host.store.bot(speaker.botId);
    const selection = ran ?? speakingBot?.modelSelection;
    host.roomMemberContexts.record(event.threadId, speaker.botId, lastContext, selection?.model,
      selection ? host.registry.get(selection.instanceId)?.models : undefined);
    const promptBytes = host.turnPromptBytes.get(event.threadId);
    host.turnPromptBytes.delete(event.threadId);
    host.turnContextBuckets.delete(event.threadId);
    host.bookTurnUsage({
      botId: speaker.botId,
      botName: speaker.name,
      threadId: event.threadId,
      instanceId: selection?.instanceId ?? "unknown",
      driverKind: (selection && host.registry.get(selection.instanceId)?.driverKind) ?? "unknown",
      model: selection?.model ?? "unknown",
      ...(event.models?.length ? { models: event.models } : {}),
      input: tokens?.input ?? 0,
      output: tokens?.output ?? 0,
      ...(typeof tokens?.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}),
      ...(promptBytes ? { promptBytes } : {}),
      costUsd: event.cost ?? null,
      ...host.turnDuration(event.threadId),
      ...settledTurnUsageFields({ threadId: event.threadId, ok: event.ok, stopped, failureCause: turn.failureCause, stopReason: event.stopReason, firstResponseMs: host.turnCounters?.(event.threadId)?.firstResponseMs, room: true }),
      trigger: routineRun
        ? { kind: "routine", routineId: routineRun.routineId, label: routineRun.routineName, ...(routineRun.runAs ? { runAsPrincipalId: routineRun.runAs } : {}) }
        : host.turnTriggers.get(event.threadId) ?? { kind: "owner" }
    });
    noteLearnedTurn(host, event, { botId: speaker.botId, instanceId: selection?.instanceId, model: selection?.model }, tokens, stopped, turn.failureCause);
    // Appends are asynchronous. Refresh after persistence so the settled
    // turn appears immediately, without waiting for another message.
    void flushUsageLedger(DATA_DIR).then(() => {
      host.groupUsageReader.refresh();
      const current = host.store.group(group.id);
      if (current) host.broadcast({ kind: "group", group: host.publicGroupState(current) });
    }).catch(host.reportBackgroundError);
    if (completedTurnId) {
      void host.scheduleTurnDigest({
        botId: speaker.botId, botName: speaker.name,
        threadId: event.threadId, turnId: completedTurnId,
        driverKind: selection && host.registry.get(selection.instanceId)?.driverKind,
        reply, from: speaker,
        isCurrent: () => host.store.groupByThread(event.threadId)?.id === group.id,
        usage: { input: tokens?.input ?? 0, output: tokens?.output ?? 0, costUsd: event.cost ?? null }
      });
    }
    host.liveTurnByThread.delete(event.threadId);
  }
}

/** One settled turn, for the learned router. The model is the person's.
 * A missing account is skipped. Learning never fails the turn. */
function noteLearnedTurn(host: any, event: any, who: { botId?: string; instanceId?: string; model?: string }, tokens: { input?: number; output?: number } | undefined, stopped: boolean, failureCause: unknown): void {
  if (!who.instanceId || !who.model) return;
  try {
    const durationMs = host.turnDuration?.(event.threadId)?.durationMs ?? 0;
    const first = host.turnCounters?.(event.threadId)?.firstResponseMs;
    const cause = typeof failureCause === "string" ? failureCause : undefined;
    host.recordLearnedTurn?.({
      threadId: event.threadId,
      ...(who.botId ? { botId: who.botId } : {}),
      instanceId: who.instanceId,
      model: who.model,
      promptTokens: tokens?.input ?? 0,
      outputTokens: tokens?.output ?? 0,
      durationMs,
      ttftMs: typeof first === "number" ? first : durationMs,
      ok: event.ok === true,
      stopped: stopped === true,
      limited: host.limitKindOf?.(cause, event.stopReason) ?? null,
      costTier: host.billsEachUse?.(host.limitFailoverConfig?.(who.instanceId)) ? 2 : 1,
    });
  } catch (error) {
    host.reportBackgroundError?.(error);
  }
}

/** #2915: where a finished turn's words reach the person, once: a card that
 * needs them (unless they muted such cards), else the late reply of a
 * routine run, else (#2901) the mirror of an MCP or teammate conversation,
 * unless the Team incidents report was already copied into the chat. */
export function relayFinishedTurn(steps: {
  attention(): { posted: boolean; reason?: string };
  lateRun(): boolean;
  background(): boolean;
}, incidentsCopied: boolean): "attention" | "muted" | "late-run" | "incidents" | "background" | "none" {
  const relayed = steps.attention();
  if (relayed.posted) return "attention";
  if (relayed.reason === "muted") return "muted";
  if (steps.lateRun()) return "late-run";
  if (incidentsCopied) return "incidents";
  return steps.background() ? "background" : "none";
}
