/**
 * POST /api/bots/:id/messages and /messages/guarded (#1388 B3).
 * Never imports server/index.ts.
 */
import { needsCommandTurn } from "../turns/turn-command.ts";
import { unprovenLine, writtenBy, type WrittenBy } from "../messages/written-by.ts";
import { randomUUID } from "node:crypto";
import { notePersonWrote } from "../team-work/person-note.ts";

import type { BusySendRequest } from "../../shared/parallel-tasks.ts";
import type { ResolvedSender } from "../../shared/wire.ts";
import type { SteerOutcome } from "../contracts.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { ReplyTarget } from "../messages/replies.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { Message } from "../store.ts";
import type { UsageTrigger } from "../usage/usage-ledger.ts";
import { approvalModeFor } from "../../shared/approval-mode.ts";
import { browserPageForSend, questionWithBrowserPage } from "../attached-browser-page.ts";
import { isBusySendRequest } from "../../shared/parallel-tasks.ts";
import { isStopIntent } from "../../shared/stop-intent.ts";
import { PERSON_STOP_TOOL_OUTPUT } from "../threads/subagent-cleanup.ts";
import {
  masterySendFacts,
  modelFamily,
} from "../achievements/achievements-mastery.ts";
import { achievementSendEvents } from "../achievements/achievements.ts";
import { admit } from "../admission.ts";
import {
  callBusyMode,
  classifyWithoutSteer,
  isSpokenCallSend,
  orchestratedSteerText,
  parallelOrWait,
} from "../busy-routing.ts";
import { decideCodeChange } from "../widgets/code-change.ts";
import { pressQuiz } from "../widgets/quiz-press.ts";
import { QUIZ_REFS } from "../../shared/widget-quiz.ts";
import { DOCUMENT_FORM_CORRECT } from "../../shared/widget-document-form.ts";
import { correctDocumentField } from "../widgets/document-form.ts";
import { comparisonColumns } from "../../shared/widget-comparison.ts";
import { comparisonRow, decideComparison, wholeRunAnswer } from "../widgets/comparison.ts";
import { prepareWidgetPress } from "../widgets/chat-widgets.ts";
import { claudeActivityEvents } from "../engines/claude-activity.ts";
import { cloudGuestSendRefusal } from "../cloud-thread-refusal.ts";
import { claimRun, skillRunsDir } from "../skills/skill-resume.ts";
import { DATA_DIR } from "../config.ts";
import { parseDataContext } from "../data-context.ts";
import { parseFeedbackAppContext } from "./feedback.ts";
import { parseDevPods } from "../dev-pods-prompt.ts";
import {
  typedCommandForTurn,
  unavailableCommandError,
} from "../harness-commands.ts";
import { recordHeldSteer } from "../turns/held-steers.ts";
import { introAdvance } from "../intro-tour.ts";
import { cancelledChatFollowup } from "../messages/message-db.ts";
import { misuseRefusal } from "../safety/misuse-guardrails.ts";
import { ORG_FULL_ACCESS_DISABLED } from "../org/org-full-access.ts";
import { promptWithReply } from "../messages/replies.ts";
import {
  personKey,
  speakerFor,
} from "../request-speaker.ts";
import { SAFE_POINT_NOTE } from "../safe-point-preempt.ts";
import { safetyHttpRefusal } from "../safety/safety-review.ts";
import {
  acceptedSendMatch,
  parseSendId,
  sendFingerprint,
} from "../messages/send-idempotency.ts";
import {
  soloGoalCommand,
  soloGoalLine,
} from "../solo-goal.ts";
import { assertWithinBudget } from "../usage/spend.ts";
import {
  queueSteeredMessage,
  queuedSteeredMessage,
} from "../turns/steer-queue.ts";
import { extractTurnImages } from "../turns/turn-images.ts";
import { noteTurnSendFacts } from "../usage/usage-turn-fields.ts";
import {
  voiceFullDuplexEnabled,
  withoutDuplexMarks,
} from "../voice/voice-call-duplex.ts";
import {
  parseVoiceCallMeta,
  voiceCallSteerPrompt,
} from "../voice/voice-call-prompt.ts";
import { parseVoiceClientTiming } from "../voice/voice-timing.ts";
import type { BotsMessagesRouteDeps } from "./bots-messages-deps.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

interface AutoRouteContext {
  replyTo?: Message;
  sendId?: string;
  sender?: ResolvedSender;
  trigger?: UsageTrigger;
  speaker?: TurnSpeaker;
  principalId?: string;
  auth?: RequestAuth;
  typed?: boolean; pressedOn?: WrittenBy["pressedOn"];
}

async function runSequencedBotSend(input: {
  auth: RequestAuth;
  body: any;
  bot: any;
  busyMode: BusySendRequest;
  dataContext: any;
  browserPageBlock?: string;
  guarded: boolean;
  replyTo: ReplyTarget | undefined;
  sendId: string | undefined;
  text: string;
  threadId: string;
  trigger: UsageTrigger;
  /** Whether the person wrote the words, and the message a press was made on; empty: the client does not say. */
  wrote: WrittenBy;
  prepareVoiceCall(): ReturnType<BotsMessagesRouteDeps["voiceCalls"]["markFor"]>;
  /** #4216: a whole line said on a call, read before the duplex marks are
   * dropped (a speech-to-text partial stays a partial with duplex off). */
  spokenLine: boolean;
  store: any;
  messageSender: any;
  cfg: any;
  threadBusy: any;
  IDENTITY: any;
  DESKTOP_MANAGED: any;
  DUPLEX_JOIN_RUNNING_TURN: any;
  activeGroupTurnForBot: any;
  autoRoutableThread: any;
  botAtThreadCapacity: any;
  busyClassifyEngine: any;
  clearUnattended: any;
  computerSelectionTurns: any;
  enginesRead: any;
  handoffs: any;
  isInternalTurn: any;
  orgFullAccessPolicy: any;
  orgJoinsRunningTurn: any;
  parksBehindCoordination: any;
  preemptAtSafePoint: any;
  refreshUnsetModelSelections: any;
  registry: any;
  routableSteers: any;
  runningRequestText: any;
  runningTurnInstance: any;
  engineSteersImages: any;
  /** botmailConfined.mayJoin: false for a press on what a confined turn drew, while an ordinary turn runs. */
  mayJoin: (threadId: string, turn: { replyTo?: ReplyTarget } & WrittenBy, text: string) => boolean;
  /** botmailConfined.joining: the words count as written while the engine takes them; call what it returns once it answered. */
  joining: (threadId: string, turns: Array<{ text: string; replyTo?: ReplyTarget } & WrittenBy>) => () => void;
  startCallBrainTurn: any;
  startDuplexCallTurn: any;
  startOfflineBriefTurn: any;
  startOrQueueDirectMessage: any;
  startParallelTask: any;
  startTurn: any;
  stoppingThreads: any;
}): Promise<any> {
  const {
    auth, body, bot, busyMode, dataContext, browserPageBlock, guarded, replyTo, sendId, text, threadId, trigger, wrote, prepareVoiceCall, spokenLine,
    store, messageSender, cfg, threadBusy,
    IDENTITY, DESKTOP_MANAGED, DUPLEX_JOIN_RUNNING_TURN,
    activeGroupTurnForBot, autoRoutableThread, botAtThreadCapacity, busyClassifyEngine,
    clearUnattended, computerSelectionTurns, enginesRead, handoffs, isInternalTurn,
    orgFullAccessPolicy, orgJoinsRunningTurn, parksBehindCoordination, preemptAtSafePoint,
    refreshUnsetModelSelections, registry, routableSteers, runningRequestText, runningTurnInstance, engineSteersImages, mayJoin, joining,
    startCallBrainTurn, startDuplexCallTurn, startOfflineBriefTurn, startOrQueueDirectMessage, startParallelTask, startTurn, stoppingThreads,
  } = input;

  if (sendId) {
    if (cancelledChatFollowup("bot", bot.id, threadId, sendId)) {
      throw Object.assign(new Error("this queued sendId was cancelled; send a new message to try again"), { status: 409 });
    }
    const accepted = acceptedSendMatch(store.messagesFor(threadId), sendId, text, replyTo?.id);
    if (accepted.kind === "conflict") {
      throw Object.assign(new Error("sendId already belongs to another message"), { status: 409 });
    }
    if (accepted.kind === "match") {
      const canonical = {
        ok: true as const,
        threadId,
        message: accepted.message,
      };
      return accepted.message.steered
        ? { ...canonical, steered: true as const }
        : canonical;
    }
    const queued = queuedSteeredMessage(bot.id, threadId, sendId);
    if (queued) {
      if (queued.text !== text || queued.replyToId !== replyTo?.id) {
        throw Object.assign(new Error("sendId already belongs to another message"), { status: 409 });
      }
      return { ok: true as const, queued: true as const, queueId: queued.id, threadId, reason: queued.reason };
    }
  }

  // Resolve first-run setup before reading admission/guarded-send
  // preconditions. Provider discovery yields, and reads a thread's own model's
  // engines at start before it may give way; transcript reservation after
  // those checks must remain synchronous.
  const ownModel = store.taskByThread(bot.id, threadId)?.modelSelection;
  const ownModelRead = ownModel && registry.engineRead?.(ownModel.instanceId, store.bot(bot.id)?.modelSelection.instanceId);
  if (ownModelRead) await ownModelRead;
  const profile = store.bot(bot.id);
  if (profile && !profile.modelSelection.instanceId && !profile.modelSelection.model) {
    if (enginesRead) await enginesRead;
    registry.forgetSnapshots();
    await refreshUnsetModelSelections();
  }
  const voiceCall = prepareVoiceCall();
  // D-20261207-027: a line said on a call may be answered by the person's own
  // local model (server/index-leaves/startCallBrainTurn.ts); any other send
  // waits for that short answer to land, then goes on below.
  const brain = guarded ? null : await startCallBrainTurn({ botId: bot.id, threadId, text, voiceCall, replyTo, sendId, dataContext,
    sender: messageSender(auth), trigger, speaker: speakerFor(auth), principalId: auth.kind === "session" ? personKey(auth.session) : undefined, auth, ...wrote });
  if (brain) return brain;
  // #8606: while the organization server is down, the person's computer
  // answers its own bots from the offline brief (server/index-leaves/
  // startOfflineBriefTurn.ts); null means the send goes on as before.
  const offline = guarded ? null : await startOfflineBriefTurn({ botId: bot.id, threadId, text, replyTo, sendId, dataContext,
    sender: messageSender(auth), trigger, speaker: speakerFor(auth), ...wrote });
  if (offline) return offline;
  const currentAtStart = store.projectBotForTask(bot.id, threadId);
  if (!currentAtStart) throw Object.assign(new Error("no such bot"), { status: 404 });
  if (!store.taskByThread(currentAtStart.id, threadId)) {
    throw Object.assign(new Error("the target task no longer exists"), { status: 409 });
  }
  // Organization server: a turn asking Full access is refused while
  // the organization does not allow it (org-full-access.ts). The
  // person picks another level; the turn never runs elevated.
  if (IDENTITY.kind === "perspicax" && approvalModeFor(currentAtStart) === "full" && !orgFullAccessPolicy()) {
    throw Object.assign(new Error(ORG_FULL_ACCESS_DISABLED.error), { status: ORG_FULL_ACCESS_DISABLED.status, code: ORG_FULL_ACCESS_DISABLED.code });
  }

  if (guarded) {
    // There is no await between these checks and startTurn's
    // synchronous transcript append / runtime reservation. In
    // particular, never steer or enqueue under stale permissions.
    const expectedMode = body.expectedApprovalMode ?? "ask";
    if (approvalModeFor(currentAtStart) !== expectedMode ||
        (expectedMode === "ask" && (currentAtStart.autoApprove === true || currentAtStart.alwaysAllow?.length))) {
      throw Object.assign(new Error("guarded sends require the exact expected approval mode; Ask cannot have remembered permissions"), { status: 409, code: "guarded_permissions" });
    }
    if (store.activeLeaf(threadId) !== body.expectedActiveLeafId) {
      throw Object.assign(new Error("the conversation changed before this message could start"), { status: 409, code: "guarded_branch" });
    }
    const guardedAdmission = admit("guarded", {}, {
      botBusy: currentAtStart.busy,
      threadBusy: threadBusy(bot.id, threadId),
      atCapacity: botAtThreadCapacity(bot.id),
      parksBehindCoordination: parksBehindCoordination(bot.id, threadId),
      groupTurn: Boolean(activeGroupTurnForBot(bot.id)),
    });
    if (guardedAdmission.action === "refuse") {
      throw Object.assign(new Error("wait for a free thread slot before retrying this message"), { status: 409, code: "guarded_busy" });
    }
    const message = await startTurn(bot.id, text, { threadId, replyTo, sendId, sender: messageSender(auth), trigger, speaker: speakerFor(auth), relayed: true, dataContext, ...wrote });
    return { ok: true as const, threadId, message };
  }

  // Full-duplex call: one live turn. Talking while the bot only
  // thinks cancels that turn, drops the steer queue, and starts only
  // this utterance (issue #292). While its tool runs, the words fall
  // through to the steer path below and join it. Flag off: steer.
  if (voiceCall?.duplex && voiceFullDuplexEnabled()) {
    const duplex = await startDuplexCallTurn(bot.id, threadId, text, replyTo, sendId, messageSender(auth), trigger, speakerFor(auth), voiceCall, wrote);
    if (duplex !== DUPLEX_JOIN_RUNNING_TURN) return duplex;
  }

  // #4216: a line said on a call while the bot works starts beside the
  // running work as its own parallel task, unless it corrects or follows
  // up that work (it steers) or needs its result (it waits): callBusyMode.
  // Lines typed while a call is open keep joining the running turn.
  // A barge-in's words wait for the one turn that answers them even once the
  // conversation has gone idle between the stop and these lines (#6627): a
  // line that forked its own turn there left the next line a second turn.
  const stopping = stoppingThreads.has(threadId);
  const callMode = (currentAtStart.busy || stopping) && busyMode === "steer" && voiceCall && spokenLine
    && autoRoutableThread(bot.id, threadId) && !isInternalTurn(threadId)
    ? callBusyMode({ text, running: runningRequestText(threadId), stopping })
    : undefined;
  // `capacity`: the bot's parallel limit refused a call request a task
  // (#4216); the receipt says so and the call tells the caller it waits
  const queueAfter = (reason?: "capacity") => {
    const queued = queueSteeredMessage(currentAtStart.id, threadId, text, {
      ...(reason ? { reason } : {}),
      replyToId: replyTo?.id,
      sendId,
      ...(dataContext ? { dataContext } : {}),
      prompt: promptWithReply(questionWithBrowserPage(text, dataContext, browserPageBlock), replyTo, cfg.profile?.name?.trim() || "User"),
      sender: messageSender(auth),
      trigger,
      speaker: speakerFor(auth),
      ...(voiceCall ? { voiceCall } : {}),
      // #2575: an AI client's prompt keeps its own turn and reply
      ...(body.aiClient === true ? { aiClient: true } : {}),
      ...wrote,
    });
    return { ok: true as const, queued: true as const, queueId: queued.id, threadId, ...(reason ? { reason } : {}) };
  };
  // A new request while this conversation works: its own task, which
  // runs now (or when a slot frees) and answers here.
  if (currentAtStart.busy && (busyMode === "parallel" || callMode === "parallel")) {
    const start = () => startParallelTask({
      botId: bot.id, threadId, text, replyTo, sendId, sender: messageSender(auth), trigger,
      speaker: speakerFor(auth), principalId: auth.kind === "session" ? personKey(auth.session) : undefined, auth,
      ...(voiceCall ? { voiceCall } : {}),
      ...(browserPageBlock ? { browserPageBlock } : {}),
      ...wrote,
    });
    // a call request past the bot's parallel limit waits in the queue
    return callMode ? parallelOrWait(start, () => queueAfter("capacity")) : start();
  }
  // After this one: wait in the queue, never joining the running turn. A
  // barge-in's words wait there even once the conversation went idle, so the
  // lines said together drain into the one answering turn (#6627).
  if ((currentAtStart.busy || stopping) && (busyMode === "after" || callMode === "after" || needsCommandTurn(text))) {
    return queueAfter();
  }
  // What a confined turn drew is answered in a confined turn: it waits for
  // its own, and stops nothing.
  if (currentAtStart.busy && !mayJoin(threadId, { replyTo, ...wrote }, text)) return queueAfter();
  // Claude can accept the message inside its live turn. If the write
  // loses a race with turn settlement, or the engine cannot steer, the
  // existing server-side queue records it atomically for the next turn.
  if (currentAtStart.busy) {
    const instance = runningTurnInstance(currentAtStart, threadId);
    let steered: SteerOutcome = "refused";
    // A live text steer has no image side channel. Keep an attachment
    // message intact for the next ordinary turn, where central image
    // admission can hand it to the provider natively.
    const resolvedAttachments = extractTurnImages(text);
    const carriesImages = resolvedAttachments.images.length > 0 || resolvedAttachments.videos.length > 0;
    const steerTarget = handoffs.current(threadId);
    const busyAdmission = admit("direct-busy", {
      carriesImages,
      // an engine that takes pictures mid-turn gets them as native input
      // (contracts: capabilities.steerImages), the same rule as acceptDirectSend
      engineCanSteerImages: engineSteersImages(instance),
      pendingComputerSelection: Boolean(computerSelectionTurns.get(threadId)?.selected),
      engineCanSteer: Boolean(instance?.adapter.capabilities.queueing && instance.adapter.steer)
        // someone else's words never join a running turn on an
        // organization server: they wait and get the gate
        && orgJoinsRunningTurn(currentAtStart, threadId, speakerFor(auth))
        // a turn being stopped takes no new words: they would be
        // withdrawn with it and never answered; they wait instead
        && !stoppingThreads.has(threadId),
    });
    // steer was offered only when a live instance could take it;
    // the second check carries that fact to the type system.
    const steerId = randomUUID();
    // Auto (server/busy-routing.ts): the bot routes the words it
    // reads, through the handle the note in front of them names.
    // Only a person's own running turn (depth 0) may route: a resumed
    // teammate reply now runs in that turn's process and still sees
    // route_message, which the route refuses at depth 1.
    const routable = busyMode === "auto" && autoRoutableThread(bot.id, threadId) && !isInternalTurn(threadId);
    const routeContext: AutoRouteContext = {
      replyTo, sendId, sender: messageSender(auth), trigger, speaker: speakerFor(auth),
      principalId: auth.kind === "session" ? personKey(auth.session) : undefined, auth, ...wrote,
    };
    if (busyAdmission.action === "steer" && instance?.adapter.steer) {
      // The pictures go as native input, their tags out of the words (acceptDirectSend does the same).
      const words = promptWithReply(questionWithBrowserPage(resolvedAttachments.text, dataContext, browserPageBlock), replyTo, cfg.profile?.name?.trim() || "User");
      if (routable) routableSteers.open(steerId, { botId: bot.id, threadId, text, context: routeContext });
      // No await between the engine's answer and the line written below.
      const joined = joining(threadId, [{ text, replyTo, ...wrote }]);
      try {
        steered = await instance.adapter
          .steer(threadId, voiceCallSteerPrompt(routable ? orchestratedSteerText(steerId, words) : words, voiceCall), { steerId, ...(resolvedAttachments.images.length > 0 ? { images: resolvedAttachments.images } : {}) })
          .catch((): SteerOutcome => "indeterminate");
      } finally { joined(); }
    }
    // steer() is awaited adapter work. The turn can settle, the task can
    // switch, or the whole bot can be deleted before its acknowledgement
    // arrives. Re-read every ownership invariant before appending even a
    // successful steer; otherwise that late acknowledgement writes a user
    // message into a task the bot no longer owns. A conflict leaves the
    // text in the client's composer/outbox to resend deliberately.
    const current = store.projectBotForTask(bot.id, threadId);
    if (!current) throw Object.assign(new Error("no such bot"), { status: 404 });
    if (!store.taskByThread(bot.id, threadId)) {
      throw Object.assign(new Error("the target task no longer exists"), { status: 409 });
    }
    const delivered = steered !== "refused";
    if (delivered) {
      if (steered === "steered" && !current.busy) {
        routableSteers.drop(steerId);
        // Said on a call, the words must get an answer: the turn
        // they were written into ended first, so they start the
        // next one (a phone has no composer to resend from).
        if (voiceCall) {
          return startOrQueueDirectMessage(bot.id, threadId, text, replyTo, sendId, messageSender(auth), trigger, speakerFor(auth), voiceCall, undefined, undefined, dataContext, browserPageBlock, wrote);
        }
        throw Object.assign(
          new Error("the running turn ended before the steered message could be recorded"),
          { status: 409 },
        );
      }
      // "indeterminate" falls through to the same record: the words
      // may already be folded into a turn whose acknowledgement was
      // lost, and handing them back for a resend could run them
      // twice. Recording them once is the honest outcome.
      // A person steering a webhook turn is present, and auto mode may
      // follow them again. But this route is also reachable from the
      // bot's own shell on a headless server (loopback is the owner
      // there), and "continue" typed by the turn itself must not be
      // the thing that lifts the block written against it — so only
      // a request that proves a person (a paired session, or the
      // desktop's owner capability, which every mutation there has
      // already shown) clears the mark.
      if (auth.kind === "session" || DESKTOP_MANAGED) clearUnattended(threadId);
      const message = store.appendMessage(threadId, {
        role: "user",
        kind: "text",
        text,
        replyToId: replyTo?.id,
        sendId,
        ...(dataContext ? { dataContext } : {}),
        steered: true,
        sender: messageSender(auth),
        ...(voiceCall ? { voiceCall } : {}),
        ...wrote,
      });
      // Written here, as the words that start a turn are (startTurn).
      store.setTaskAskedAt(bot.id, threadId, message.at);
      // #3461: the bot that opened this thread is told what the person wrote
      notePersonWrote({ botId: bot.id, threadId, text, at: message.at });
      // background-sweep.ts: what the server archived is theirs again
      if (store.taskByThread(bot.id, threadId)?.openedBy?.kind !== "agent") store.restoreAutoArchived(bot.id, threadId);
      // Durable while the engine process holds them: a crash or stop can
      // resume them once (held-steers.ts).
      try {
        recordHeldSteer(DATA_DIR, { botId: bot.id, threadId, messageId: message.id, text, at: message.at });
      } catch (error) {
        console.warn(`held-steers: could not record steered message: ${error instanceof Error ? error.message : String(error)}`);
      }
      // Offered to the next turn again unless the person stops this one.
      handoffs.steered(threadId, steerTarget, instance?.instanceId, message.id, steerId);
      if (routable) routableSteers.bind(steerId, message.id);
      return { ok: true as const, steered: true as const, threadId, message };
    }
    routableSteers.drop(steerId);
    if (!current.busy) {
      return startOrQueueDirectMessage(bot.id, threadId, text, replyTo, sendId, messageSender(auth), trigger, speakerFor(auth), voiceCall, undefined, undefined, dataContext, browserPageBlock, wrote);
    }
    // Auto, and the running turn cannot take the words live (this
    // engine cannot steer, or the steer was refused): the server
    // routes them, a parallel task or the queue, never an error. A
    // turn being stopped keeps them for the next turn, as before.
    if (routable && !stoppingThreads.has(threadId)) {
      const decided = await classifyWithoutSteer({ text, running: runningRequestText(threadId), generateText: busyClassifyEngine(bot.id) });
      console.log(`[busy-route] ${bot.id}/${threadId} ${decided.mode} (${decided.by}, no live steer)`);
      const after = store.projectBotForTask(bot.id, threadId);
      if (!after || !store.taskByThread(bot.id, threadId)) throw Object.assign(new Error("the target task no longer exists"), { status: 409 });
      // the running turn ended while the model answered: a plain turn
      if (!after.busy) return startOrQueueDirectMessage(bot.id, threadId, text, replyTo, sendId, messageSender(auth), trigger, speakerFor(auth), voiceCall, undefined, undefined, dataContext, browserPageBlock, wrote);
      if (decided.mode === "parallel") return startParallelTask({ botId: bot.id, threadId, text, ...routeContext, ...(browserPageBlock ? { browserPageBlock } : {}) });
    }
    // 2026-10-28: the person's words never wait for the whole turn.
    // The running turn stops at its next safe point (the end of its
    // tool call) and the queue answers them at once. Only their own
    // 1:1 turn: a routine run, another person's turn on an
    // organization server, a call or a turn being stopped keep the
    // queue as before.
    // #4528: an open permission card does not hold the person's next
    // message. The safe-point cut keeps that card. A sibling question's
    // answer is a different route and does not preempt here.
    const preempt = !voiceCall && !stoppingThreads.has(threadId)
      && (auth.kind === "session" || DESKTOP_MANAGED || IDENTITY.kind !== "perspicax")
      && !store.taskByThread(bot.id, threadId)?.routineRunId && !store.groupByThread(threadId)
      && orgJoinsRunningTurn(current, threadId, speakerFor(auth));
    const words = promptWithReply(questionWithBrowserPage(text, dataContext, browserPageBlock), replyTo, cfg.profile?.name?.trim() || "User");
    const queued = queueSteeredMessage(current.id, threadId, text, {
      replyToId: replyTo?.id,
      sendId,
      ...(dataContext ? { dataContext } : {}),
      prompt: preempt ? `${SAFE_POINT_NOTE}\n${words}` : words,
      sender: messageSender(auth),
      trigger,
      speaker: speakerFor(auth),
      ...(voiceCall ? { voiceCall } : {}),
      ...wrote,
    });
    if (preempt) preemptAtSafePoint(current.id, threadId);
    return { ok: true as const, queued: true as const, queueId: queued.id, threadId, ...(preempt ? { preempting: true as const } : {}) };
  }
  // #7003: the #1194 opt-in parks a word behind the outstanding teammate
  // work of a conversation whose thread reads free (no live turn, the
  // assignments still out). This route never asked: only the start/queue
  // seam below did, so the word started its own turn at once and the
  // receipt said "started" for words the person chose to park. The same
  // decision the seam makes, made here: the words wait in the queue.
  if (parksBehindCoordination(bot.id, threadId)) return queueAfter();
  return startOrQueueDirectMessage(bot.id, threadId, text, replyTo, sendId, messageSender(auth), trigger, speakerFor(auth), voiceCall, undefined, undefined, dataContext, browserPageBlock, wrote);
}

/** A quiz action ("answer" or "next"). Any other ref is some other card. */
const quizRef = (ref: unknown): boolean => typeof ref === "string" && (QUIZ_REFS as readonly string[]).includes(ref);

async function handleBotMessagePost(deps: BotsMessagesRouteDeps, ctx: RouteContext): Promise<typeof PASS | void> {
  const { req, res, path, method, auth, json, readBody } = ctx;
  const {
    achievementCallStarts, actorPrincipalId, activeGroupTurnForBot, appendSoloGoalRow, autoRoutableThread,
    botAtThreadCapacity, busyClassifyEngine, cfg, clearUnattended, closeCutToolRows, computerSelectionTurns,
    confirmStop, delegatedRequest, DESKTOP_MANAGED, devPodsThreads, DUPLEX_JOIN_RUNNING_TURN, enginesRead,
    finishUntilRuns, guardedSendSchema, handoffs, harnessCommandSource, harnessCommandSpeaker, harnessCommands,
    IDENTITY, isInternalTurn, liveTurnByThread, masteryThreadModel, messageSender, misuseActor, noteStreamSend,
    orgFullAccessPolicy, orgJoinsRunningTurn, ownPageContext, parksBehindCoordination, preemptAtSafePoint,
    recordAchievements, recordMastery, refreshUnsetModelSelections, registry, requirePinnedClientThread,
    resolveReplyTarget, routeThreadId, routableSteers, routines, runningRequestText, runningTurnInstance, engineSteersImages,
    sendSequencer, soloGoalReceipts, soloGoals, startCallBrainTurn, startDuplexCallTurn, startOfflineBriefTurn, startOrQueueDirectMessage, startParallelTask,
    idleThreads, startTurn, stoppingThreads, stopDirectThreadByPerson, store, threadBusy, usageTriggerFor, voiceCalls,
    voiceLatency, widgetPressesInFlight, feedback,
  } = deps;
  let m: RegExpMatchArray | null = null;
  m = path.match(/^\/api\/bots\/([\w-]+)\/messages(?:\/(guarded))?$/);
  if (m && method === "POST") {
    const guarded = m[2] === "guarded";
    const body = await readBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(res, 400, { error: "body must be a JSON object" });
    }
    // A press on a widget (`widgetAction`) is a person's own tap in one of
    // this workspace's clients: a relay has no widget to press. A client
    // that writes the field as null on an ordinary send means no press.
    const pressed = body.widgetAction !== undefined && body.widgetAction !== null;
    if (guarded && pressed) return json(res, 400, { error: "guarded sends cannot answer a widget" });
    // whose words they are, and which of them the person wrote; a press on a widget never is
    const wrote = writtenBy(pressed ? { ...body, typed: false, pressedOn: undefined } : body, req.headers);
    // before a press settles anything: what nothing proves the sender of presses nothing
    if (wrote.unproven && (guarded || pressed)) return json(res, 400, { error: "a line with no proven sender is text only" });
    // External interfaces must opt into a distinct route: an older server
    // returns 404 rather than silently ignoring safety preconditions.
    const guardedBody = guarded ? guardedSendSchema.safeParse(body) : null;
    if (guardedBody && !guardedBody.success) {
      const onBehalfOfInvalid = guardedBody.error.issues.some((issue: any) => issue.path[0] === "onBehalfOf");
      return json(res, 400, { error: onBehalfOfInvalid
        ? "onBehalfOf must name the person with an email address, a name, or both"
        : "guarded sends require threadId, sendId, text and expectedActiveLeafId" });
    }
    // A press sends no words of its own: the server writes them from the
    // stored widget below, once the task and the sendId are known.
    const typed = pressed ? "" : String(body.text ?? "").trim();
    if (!pressed && !typed) return json(res, 400, { error: "text required" });
    // words said on a voice call: the turn gets the phone-call instruction
    const parsedVoiceCall = parseVoiceCallMeta(body.voiceCall);
    if (parsedVoiceCall && "error" in parsedVoiceCall) return json(res, 400, { error: parsedVoiceCall.error });
    // Server duplex off: the page's duplex and speculative marks are
    // dropped, so the turn takes the pre-0.5.0 steer path and its prompt
    // never mentions a duplex opener.
    const sentVoiceCall = parsedVoiceCall && !voiceFullDuplexEnabled()
      ? withoutDuplexMarks(parsedVoiceCall)
      : parsedVoiceCall;
    const bot = store.bot(m[1]);
    if (!bot) return json(res, 404, { error: "no such bot" });
    requirePinnedClientThread(auth, req, bot.id, body.threadId);
    // on someone's behalf: the thread it would stop is resolved first, and
    // a confidential one is not there (routeThreadId)
    if (delegatedRequest()) routeThreadId(bot, body.threadId);
    if (body.threadId !== undefined && (typeof body.threadId !== "string" || !/^[\w-]+$/.test(body.threadId))) {
      return json(res, 400, { error: "threadId must be a task id" });
    }
    // A retry carries its original task. That lets us return the canonical
    // receipt after a task switch, while a genuinely new send still has to
    // target the task that is active now. On an organization server: the
    // sender's own thread, started for them on their first message.
    const threadId = routeThreadId(bot, body.threadId);
    const notYours = cloudGuestSendRefusal(auth, threadId);
    if (notYours) return json(res, 403, { error: notYours });
    // The product facts of this send for its turn's ledger row (server/usage/
    // usage-turn-fields.ts), kept in memory until the turn settles. A send
    // said on a call is a voice turn whatever its client named; the attachment
    // count is read from the message's own tags, never a file name. While the
    // productInsights flag is off nothing is kept.
    if (!guarded) noteTurnSendFacts(threadId, { via: sentVoiceCall ? "voice" : body.via, text: typed, lang: body.lang });
    // A correction on a document form is kept for the field; it starts no turn and reaches the bot only with Create.
    if (pressed && typeof body.widgetAction === "object" && body.widgetAction.ref === DOCUMENT_FORM_CORRECT) {
      // only a thread of the bot in the URL: messagesFor is keyed by thread id alone
      const form = store.taskByThread(bot.id, threadId) && store.messagesFor(threadId).find((message: Message) => message.id === body.widgetAction.messageId && message.role === "bot" && message.widget?.documentForm);
      if (!form) return json(res, 404, { error: "That form is not in this conversation." });
      const kept = correctDocumentField({ store, threadId, message: form, values: body.widgetAction.values });
      return kept.ok ? json(res, 200, { ok: true, threadId, widgetMessage: kept.message }) : json(res, kept.status, { error: kept.error });
    }
    if (pressed && typeof body.widgetAction === "object") {
      const { messageId, ref, rev } = body.widgetAction;
      // A quiz press is graded here, before the later "switched tasks" answer.
      // A thread that is not this bot's is not opened: another person's quiz
      // stays unread, and the press is refused.
      const onThisBot = store.taskByThread(bot.id, threadId);
      if (!onThisBot && quizRef(ref)) return json(res, 403, { error: "the bot switched tasks before it could receive the message" });
      const quiz = onThisBot
        ? pressQuiz({ store, threadId, messageId, ref, rev, values: body.widgetAction.values, sendId: parseSendId(body.sendId) })
        : undefined;
      if (quiz) return json(res, quiz.status, quiz.body);
      const proposal = typeof messageId === "string" && store.taskByThread(bot.id, threadId)
        ? store.messagesFor(threadId).find((message: Message) => message.id === messageId && message.role === "bot" && message.widget?.codeChange)
        : undefined;
      const comparison = !proposal && typeof messageId === "string" && store.taskByThread(bot.id, threadId)
        ? comparisonRow(store, threadId, messageId) : undefined;
      if (comparison) {
        if ((rev ?? 0) !== (comparison.widget?.rev ?? 0) || typeof ref !== "string") {
          return json(res, 409, { error: "This comparison changed. Review it and press again." });
        }
        const decision = await decideComparison({
          store, threadId, message: comparison, ref, sendId: parseSendId(body.sendId),
          stopRun: (runThread) => stopDirectThreadByPerson(bot.id, runThread),
          // a run's thread is read only when it is a thread of this bot
          wholeAnswer: (runThread) => store.taskByThread(bot.id, runThread)
            ? wholeRunAnswer(store.messagesFor(runThread), comparisonColumns(comparison.widget?.root).find((column) => column.threadId === runThread)?.text ?? "")
            : undefined,
        });
        return decision.ok ? json(res, 200, { ok: true, threadId, widgetMessage: decision.message })
          : json(res, decision.status, { error: decision.error });
      }
      if (proposal) {
        if ((rev ?? 0) !== (proposal.widget.rev ?? 0) || (ref !== "confirm" && ref !== "cancel")) {
          return json(res, 409, { error: "This code proposal changed. Review it and press again." });
        }
        const principal = deps.codeChangePrincipal(auth);
        const decision = decideCodeChange({
          store, threadId, message: proposal, principal, scope: deps.codeChangeScope(bot, threadId, principal), ref, sendId: parseSendId(body.sendId),
        });
        return decision.ok ? json(res, 200, { ok: true, threadId, widgetMessage: decision.message })
          : json(res, decision.status, { error: decision.error });
      }
    }
    // A named thread that is not this bot's comes back from routeThreadId as
    // written: nothing below reads or writes it (a call mark, /feedback,
    // /goal status and stop answer before the send's own check further down).
    if (!store.taskByThread(bot.id, threadId)) {
      return json(res, 409, { error: "the bot switched tasks before it could receive the message" });
    }
    // A line whose sender nothing proves (a text, a call known by the number it shows, an application, or what a bot writes in the
    // person's name on one) is only words: it starts or stops no goal and answers no card. A turn of its own answers it,
    // confined (index-leaves/botmailConfined.ts).
    if (wrote.unproven) {
      const sentBy = unprovenLine(body);
      try {
        assertWithinBudget(cfg, DATA_DIR);
      } catch (error) {
        return json(res, 409, { error: error instanceof Error ? error.message : String(error), code: "spend_cap" });
      }
      return json(res, 202, await deps.acceptDirectSend({
        botId: bot.id, threadId, text: typed, sendId: parseSendId(body.sendId), sender: messageSender(auth), trigger: usageTriggerFor(auth), speaker: speakerFor(auth),
        via: sentBy === "application" ? undefined : sentBy ?? undefined, ...(body.aiClient === true ? { aiClient: true } : {}), personPresent: false, ...wrote,
      }));
    }
    // While the thread is on a live call, every send to it is a call turn,
    // marked or not (typed words, a retry, an old page): server state,
    // not only the page's mark (server/voice/voice-call-session.ts).
    const voiceCall = guarded ? sentVoiceCall : voiceCalls.markFor(threadId, sentVoiceCall);
    // #2618, #3299: a /feedback typed in any chat and the answers to its one
    // question or its Send card are the server's own short flow: no turn
    // runs (server/feedback/service.ts). Ahead of the engine command check,
    // which would refuse /feedback as an unknown command.
    if (feedback && !guarded && !pressed && !voiceCall) {
      const feedbackSendId = parseSendId(body.sendId);
      const sameSendId = feedbackSendId ? store.messagesFor(threadId).find((m: any) => m.role === "user" && m.sendId === feedbackSendId) : undefined;
      // #2842: only a retry of the same text gets the earlier receipt; a
      // different text under that sendId goes on to the send path's own
      // conflict check (409).
      const earlier = sameSendId && sameSendId.text === typed ? sameSendId : undefined;
      const app = parseFeedbackAppContext(body.feedback);
      const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;
      const handled = earlier ?? feedback.handleMessage({
        botId: bot.id, threadId, text: typed, principalId: actorPrincipalId(auth) || null,
        ...(feedbackSendId ? { sendId: feedbackSendId } : {}), sender: messageSender(auth),
        ...(app ? { app } : {}), ...(userAgent ? { userAgent } : {}),
      });
      if (handled) return json(res, 202, { ok: true, threadId, message: handled });
    }
    // A goal for this one bot. A team channel keeps its own /goal.
    const solo = !guarded && !voiceCall && !pressed
      ? soloGoalCommand(typed, body.mode === "goal" ? "goal" : undefined)
      : { kind: "none" as const };
    if (solo.kind === "status" || solo.kind === "stop") {
      // a retry of the same send answers with the row it already wrote
      const receiptKey = typeof body.sendId === "string" && body.sendId ? `${threadId}:${body.sendId}` : null;
      const earlier = receiptKey ? soloGoalReceipts.get(receiptKey) : undefined;
      if (earlier) return json(res, 200, { ok: true, threadId, message: earlier });
      if (solo.kind === "stop") {
        soloGoals.stop(threadId);
        if (threadBusy(bot.id, threadId)) await stopDirectThreadByPerson(bot.id, threadId);
      }
      const message = appendSoloGoalRow(threadId, soloGoalLine(soloGoals.get(threadId)));
      if (receiptKey) {
        soloGoalReceipts.set(receiptKey, message);
        if (soloGoalReceipts.size > 500) soloGoalReceipts.delete(soloGoalReceipts.keys().next().value!);
      }
      return json(res, 200, { ok: true, threadId, message });
    }
    // #1372: the person's message is the goal they typed, nothing more.
    // The instruction rides the system prompt while the goal works.
    const postedText = solo.kind === "start" ? solo.goal : typed;
    // An engine command the chat cannot run is refused before it is
    // recorded (server/harness-commands.ts). /goal is Sagax's own.
    if (solo.kind !== "start" && typed.startsWith("/")) {
      const command = await typedCommandForTurn(extractTurnImages(typed).text, harnessCommandSource(bot, threadId, { speaker: harnessCommandSpeaker(auth) }), harnessCommands);
      if (command.kind === "unavailable") return json(res, 409, unavailableCommandError(command));
    }
    // Who this message is from, for the ledger. It is captured here and
    // travels with the message: into the turn it starts, or into the queue
    // until it drains. A message steered into someone else's running turn
    // books nothing — that turn stays with whoever started it. A guarded
    // relay (the Slack worker, which already holds admin scope to reach
    // this route) names the person it acts for.
    const onBehalfOf = guardedBody?.data?.onBehalfOf;
    const trigger: UsageTrigger = onBehalfOf
      ? { kind: "user", ...(onBehalfOf.email ? { email: onBehalfOf.email } : {}), ...(onBehalfOf.name ? { label: onBehalfOf.name } : {}) }
      : usageTriggerFor(auth);
    // The send is acknowledged before the turn starts, so a workspace at its
    // spend limit is refused here, where the person can see it.
    try {
      assertWithinBudget(cfg, DATA_DIR);
    } catch (error) {
      return json(res, 409, { error: error instanceof Error ? error.message : String(error), code: "spend_cap" });
    }
    if (!store.taskByThread(bot.id, threadId)) {
      return json(res, 409, { error: "the bot switched tasks before it could receive the message" });
    }
    let sendId = parseSendId(body.sendId);
    // One spoken utterance is delivered once: a second send of it (a retry
    // with a new send id) answers with the first one's receipt.
    if (voiceCall?.utteranceId && sendId) {
      const claim = voiceCalls.claimUtterance(threadId, voiceCall.callId, voiceCall.utteranceId, sendId);
      if (!claim.first) sendId = claim.sendId;
      else voiceLatency.received(threadId, voiceCall.utteranceId, parseVoiceClientTiming((body.voiceCall as Record<string, unknown> | undefined)?.timing));
    }
    // The press becomes an ordinary message that replies to its widget:
    // the label, then one line per field. Nothing is written yet.
    const press = pressed ? prepareWidgetPress(store, threadId, body.widgetAction, sendId) : null;
    if (press && !press.ok) return json(res, press.status, { error: press.error, ...(press.code ? { code: press.code } : {}) });
    // An in-app destination (open_page, open_routine, open_run) was opened
    // on the device: record the press as the person's message, marked done,
    // and run no turn. The model reads it on its next turn as already done
    // (server/messages/replies.ts transcriptText); it is never asked to do it.
    if (press?.ok && press.device) {
      const earlier = sendId ? store.messagesFor(threadId).find((m: Message) => m.role === "user" && m.sendId === sendId) : undefined;
      if (earlier) return json(res, 200, { ok: true, threadId, message: earlier, device: true });
      const message = store.appendMessage(threadId, {
        role: "user", kind: "text", text: press.text, replyToId: press.messageId,
        deviceAction: { type: press.device.type }, ...(sendId ? { sendId } : {}), sender: messageSender(auth), provenance: wrote.provenance,
      });
      return json(res, 202, { ok: true, threadId, message, device: true });
    }
    // A pick on the new bot's intro cards stays in that guided conversation.
    // Any other text falls through and the turn runs as usual.
    const intro = !guarded && !pressed && !voiceCall ? introAdvance(store.messagesFor(threadId), typed) : null;
    if (intro) {
      const message = store.appendMessage(threadId, { role: "user", kind: "text", text: typed, ...(sendId ? { sendId } : {}), provenance: wrote.provenance });
      // an onboarding card, no permission; full-access: exempt
      if (intro.kind === "card") store.appendMessage(threadId, { role: "bot", kind: "options", card: intro.card });
      else {
        // #3431: a new bot adds its first question to its closing line
        const question = typeof deps.proactiveIntroQuestion === "function" ? await deps.proactiveIntroQuestion(bot.id, auth) : "";
        store.appendMessage(threadId, { role: "bot", kind: "text", text: question ? `${intro.text} ${question}` : intro.text });
      }
      return json(res, 202, { ok: true, threadId, message });
    }
    const text = press ? press.text : postedText;
    const target = resolveReplyTarget(threadId, press ? press.messageId : body.replyToId);
    // Only here is a reply known to be a press: a copy of the widget row
    // says so to whatever composes the prompt (server/messages/replies.ts). A typed
    // reply to the same row carries no such mark, whatever its words.
    const replyTo: ReplyTarget | undefined = press && target ? { ...target, widgetPress: { label: press.label, action: press.action } } : target;
    const pressKey = press?.settles ? `${threadId}:${press.messageId}` : undefined;
    if (pressKey && widgetPressesInFlight.has(pressKey) && !(sendId && widgetPressesInFlight.get(pressKey) === sendId)) {
      return json(res, 409, { error: "That answer is already on its way." });
    }
    // A Data context is put in front of the words the model gets, and a
    // press is read by its first line (server/messages/replies.ts): it carries none.
    const dataContext = press ? undefined : ownPageContext(parseDataContext(body.dataContext), bot.id, auth, threadId);
    // the coding view is on for the device that sent this (server/dev-pods-prompt.ts)
    devPodsThreads.note(threadId, parseDevPods(body.devPods));
    if (!guarded && !pressed) deps.followUpPreference?.note(speakerFor(auth), body.followUpSuggestions);
    // Single stream (server/streams/single-stream.ts): a client showing one
    // continuous conversation (threads off) marks this thread a stream
    // segment; a client showing threads clears the mark. A client that says
    // nothing (an older build, the phone, a relay) leaves it as it is.
    if (typeof body.singleStream === "boolean" && !guardedBody) noteStreamSend(bot.id, threadId, body.singleStream);
    // What a send to a busy conversation does (shared/parallel-tasks.ts):
    // join the running turn (steer, the default), run as its own task in
    // parallel, or wait for the running turn (after).
    if (body.busyMode !== undefined && !isBusySendRequest(body.busyMode)) {
      return json(res, 400, { error: "busyMode must be auto, steer, parallel or after" });
    }
    // On a call, words said while the bot works start here as "steer";
    // runSequencedBotSend then routes a whole spoken line by callBusyMode
    // (#4216: a new request starts beside the running work, a correction
    // steers it). No chooser asks.
    // Auto (what the apps ask since 2026-10-18, `routeWhileBusy: true`, a
    // field an older server ignores, or busyMode "auto"): the bot
    // orchestrates (server/busy-routing.ts). A send that names no mode (the
    // API, an older build) keeps joining the running turn.
    // #1372: a new goal waits for the running turn, so the turn that takes
    // it up carries the goal's instruction in its system prompt.
    const busyMode: BusySendRequest = guardedBody || voiceCall ? "steer"
      : solo.kind === "start" ? "after"
        : (body.busyMode ?? (body.routeWhileBusy === true ? "auto" : "steer"));
    const messageSpeaker = speakerFor(auth);
    const postedActor = misuseActor(messageSpeaker.origin === "person" ? messageSpeaker.principalId : undefined, messageSpeaker.origin);
    const messageMisuse = misuseRefusal(text, { ...postedActor, surface: "message", botId: bot.id, threadId });
    if (messageMisuse) return json(res, messageMisuse.status, { error: messageMisuse.message, code: messageMisuse.code, ...(messageMisuse.reason ? { reason: messageMisuse.reason } : {}) });
    const postedSafety = safetyHttpRefusal({ text, surface: "message", triage: postedActor.triage, ...(postedActor.principalId ? { principalId: postedActor.principalId } : {}), botId: bot.id, threadId });
    if (postedSafety) return json(res, postedSafety.status, { error: postedSafety.message, code: postedSafety.code });
    // "stop", "arrête", "attends", "wait" alone while this thread works:
    // the same stop as POST /interrupt for this thread
    // (shared/stop-intent.ts), never words steered into the turn it asks
    // to end. 2026-10-28: the person's words stay in the conversation and
    // the bot answers them with one "Stopped" line; calls the stop cut
    // short say so on their own rows.
    if (!pressed && !voiceCall && threadBusy(bot.id, threadId) && isStopIntent(text)) {
      const sendKey = parseSendId(body.sendId);
      const earlier = sendKey ? store.messagesFor(threadId).find((m: any) => m.role === "user" && m.sendId === sendKey) : undefined;
      if (earlier) return json(res, 200, { ok: true, threadId, stopped: true, message: earlier });
      const stoppedTurnId = liveTurnByThread.get(threadId);
      const message = store.appendMessage(threadId, { role: "user", kind: "text", text, ...(sendKey ? { sendId: sendKey } : {}), sender: messageSender(auth), provenance: wrote.provenance });
      const run = routines!.activeBotRunForBot(bot.id);
      if (run?.threadId === threadId) {
        // #3300: frees the conversation when the run's setup never returns
        const free = idleThreads.stopping(bot.id, threadId);
        await routines!.cancelRun(run.id);
        free();
      } else await stopDirectThreadByPerson(bot.id, threadId);
      closeCutToolRows(threadId, PERSON_STOP_TOOL_OUTPUT);
      confirmStop(threadId, stoppedTurnId);
      return json(res, 200, { ok: true, threadId, stopped: true, message });
    }
    // After stop: a refused page must not start a goal, and "stop" still stops.
    const pageDecision = browserPageForSend({
      guarded, pressed: Boolean(press), goal: body.mode === "goal" || solo.kind === "start", page: body.browserPage,
    });
    if (pageDecision.error) return json(res, 400, { error: pageDecision.error });
    const browserPageBlock = pageDecision.block;
    if (pressKey) widgetPressesInFlight.set(pressKey, sendId);
    // #1372: the goal starts only now, after every refusal above; a send
    // refused below puts back what was there. A person writing again in a
    // conversation whose goal waits on them sets it working again.
    const goalBefore = soloGoals.get(threadId);
    if (solo.kind === "start") soloGoals.start(threadId, solo.goal);
    else if (!pressed && !voiceCall && !guarded) soloGoals.resume(threadId);
    // #1329: the person wrote: the relaunch count starts over.
    finishUntilRuns.reset(threadId);
    const restoreGoal = () => { if (solo.kind === "start") soloGoals.restore(threadId, goalBefore); };
    const receipt = await sendSequencer.run(
      sendId ? `bot:${bot.id}:${threadId}:${sendId}` : undefined,
      sendFingerprint(text, replyTo?.id),
      async () => {
        let acceptLanguage: (() => void) | undefined;
        const prepareVoiceCall = () => {
          if (!voiceCall || guarded || pressed) return voiceCall;
          const prepared = voiceCalls.prepareReplyLanguage(threadId, voiceCall, text);
          acceptLanguage = prepared.accept;
          return prepared.mark;
        };
        const claim = body.work && claimRun(skillRunsDir(DATA_DIR, bot.id), deps.channelFilterViewerId(auth), threadId, body.work, Date.now());
        if (body.work && !claim) throw Object.assign(new Error("This work is no longer available."), { status: 409 });
        const result = await runSequencedBotSend({
          auth, body, bot, busyMode, dataContext, browserPageBlock, guarded, replyTo, sendId, text, threadId, trigger, prepareVoiceCall,
          wrote,
          spokenLine: !guarded && isSpokenCallSend(parsedVoiceCall ?? undefined),
          store, messageSender, cfg, threadBusy,
          IDENTITY, DESKTOP_MANAGED, DUPLEX_JOIN_RUNNING_TURN,
          activeGroupTurnForBot, autoRoutableThread, botAtThreadCapacity, busyClassifyEngine,
          clearUnattended, computerSelectionTurns, enginesRead, handoffs, isInternalTurn,
          orgFullAccessPolicy, orgJoinsRunningTurn, parksBehindCoordination, preemptAtSafePoint,
          refreshUnsetModelSelections, registry, routableSteers, runningRequestText, runningTurnInstance, engineSteersImages, mayJoin: deps.botmailConfined.mayJoin, joining: deps.botmailConfined.joining,
          startCallBrainTurn, startDuplexCallTurn, startOfflineBriefTurn, startOrQueueDirectMessage, startParallelTask, startTurn, stoppingThreads,
        }).catch((error: unknown) => {
          claim?.restore();
          throw error;
        });
        if (!result.message && !result.queued) claim?.restore();
        // Duplex can acknowledge a stop or a superseded send without admitting words.
        if (result.message || result.queued === true) acceptLanguage?.();
        return result;
      },
    ).catch((error: unknown) => {
      restoreGoal();
      throw error;
    }).finally(() => {
      if (pressKey) widgetPressesInFlight.delete(pressKey);
    });
    // Only an accepted message (started, steered or queued) answers the
    // widget. A retry of the press that already did changes nothing. A
    // queued one is remembered by its slot: cancelling it reopens the widget.
    press?.settle(receipt && typeof receipt === "object" && "queueId" in receipt && typeof receipt.queueId === "string" ? receipt.queueId : undefined);
    const person = actorPrincipalId(auth);
    recordAchievements(person, achievementSendEvents({ text, ...(voiceCall ? { voiceCall } : {}) }, achievementCallStarts, Date.now()));
    if (voiceCall) {
      const family = modelFamily(masteryThreadModel(threadId));
      recordAchievements(person, claudeActivityEvents({ family, kind: "voice" }));
    }
    // a correction into the running turn (steer, queued into it) counts for Prompter
    recordMastery(masterySendFacts({ threadId, text, steered: busyMode === "steer" && (receipt as { queued?: unknown }).queued === true }, person));
    return json(res, 202, browserPageBlock && receipt && typeof receipt === "object" ? { ...receipt, page: true } : receipt);
  }
  return PASS;
}

export function createBotsMessagesSendRoutes(deps: BotsMessagesRouteDeps): RouteHandler {
  return (ctx) => handleBotMessagePost(deps, ctx);
}
