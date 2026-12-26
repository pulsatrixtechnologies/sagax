// @ts-nocheck
import type { Coordinator } from "../coordinator.ts";

export function buildCoordinator({
  createCoordinator, DATA_DIR, store, coordinatorValidate, reviewHolds, parkedComputerSeatTaken, parkedSeats,
  turnResources, computerControl, groupIsWorking, canAdmitDirectTurn, noteQueuedBehindPerson, coordinatorSlotUse,
  isUnattended, languageOfPerson, joinPerson, sendSummary, redactSecretsInText, commandReceipt, botTurnLimit,
  queueTeamWorkFrames, broadcast, IDENTITY, publicGroupState, settleTrackedRequest, wireBot, sendReceipts,
  drainQueuedSends, closeReportedWork, peerReviews, THREAD_DELETED, offerPeerNotice, requestInReply,
  teammateNames, coordinationAccountRetries, endComputerWait, followupEndedRoots, failedTurnTool,
  roomHandoffProblem, recordMastery, masteryDelegationFacts, achievementThreadPerson, masteryThreadModel,
  goalWorkerTurns, handoffOutcomeFor, noteIncomingHandoffResult, markTaskContextExternallyUpdated,
  RELAY_RESULT_MAX, directRequestOwners, relayShown, clearRelayedStream, stripRequesterAddress, turnAnswers,
  notify, deliverableNotification, settleParallelTask, runRootTurn, runRoomRootTurn, coordinationLiveRosterBlock,
  coordinationSystemInstructions, noteIncomingHandoff, markInternalTurn, teammateNameFor, markUnattended,
  relayStreams, turnToolEvidence, interruptDirectThread, reportBackgroundError, peerSpeaker, turnSpeakers,
  startTurn, MAX_COMMS_DEPTH, OUTSIDE, beginGroupTurnOperation, waitForChatRoomMember, runGroupMemberTurn,
  groupProviderHandshakeStarted, groupProviderHandshakeSettled, groupQueues, finishGroupTurnOperation, cfg,
  postInputRequest, teammateQuestionHooks, settleInputRequests, delegatedLevel, followupAtBoot,
  TURN_CUT_BY_RESTART, outwardActions, turnRows,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const coordinator: Coordinator = createCoordinator({
    dataDir: DATA_DIR,
    // threads that turned confidential before their teammate work was
    // forgotten (an older release): forgotten once the runtime opens
    confidentialThreads: () => store.bots.flatMap(bot => store.tasks(bot.id).filter(task => task.confidential === true).map(task => task.threadId)),
    // a confidential thread's turns are recorded without words, and forgotten
    // once settled (docs/confidential-threads.md)
    isConfidential: threadId => store.isConfidentialThread(threadId),
    now: Date.now,
    log: line => console.error("coordinator:", line),
    // The one-time import of the delegation ledger names threads the ledger
    // did not: a target's standing thread, a source thread's bot.
    legacyThreads: {
      standingThreadOf: botId => (0, liveDeps.botMainThread)(botId) ?? store.bot(botId)?.threadId,
      botOfThread: threadId => store.botByThread(threadId)?.id,
    },
    host: {
      validate: coordinatorValidate,
      // Delegations' admission (canAdmitDirectTurn): a free slot admits work
      // beside a sibling that is running (#1589) or waiting on the person, so a
      // card holds only its own thread. Never overlap the addressed thread,
      // exceed capacity, or race a group turn. Work that waits for a slot such
      // a card holds says so, once, where it was sent.
      busy: n => {
        if (reviewHolds(n)) return true;
        // A root parked at the computer wait ceiling waits for its seat, not
        // only for a free slot (#1651, #2204).
        if (parkedComputerSeatTaken({ parkedSeats, turnResources, computerControl }, n.id)) return true;
        // A normal one-way send starts once its sender's turn ends (send_to_bot);
        // priority now starts at once when a slot is free.
        if (n.oneWay && n.priority !== "now" && n.parentId && ["source", "running"].includes(coordinator.node(n.parentId)?.status ?? "")) return true;
        if (n.groupId) return Boolean(store.bot(n.botId)?.busy || (store.group(n.groupId) && groupIsWorking(store.group(n.groupId)!)));
        if (canAdmitDirectTurn(n.botId, n.threadId)) return false;
        noteQueuedBehindPerson(n);
        return true;
      },
      // DEL-08: capacity with one reserved person slot (see canStart).
      slotUse: coordinatorSlotUse,
      peerReport: (root, entries) => {
        if (!store.taskByThread(root.botId, root.threadId) || isUnattended(root.botId, root.threadId)) return false;
        const french = languageOfPerson(joinPerson(root.threadId)).startsWith("fr");
        const lines = entries.map(entry => {
          const answer = entry.result === undefined ? (french ? "En attente de sa réponse." : "Awaiting a reply.")
            : sendSummary(redactSecretsInText(entry.result)) || (french ? "Aucune réponse reçue." : "No answer received.");
          return `* ${entry.name}: ${answer}`;
        });
        const text = lines.join("\n");
        const key = { kind: "team.peer_report", key: root.id };
        const existing = commandReceipt<Message>(key.kind, key.key)?.result;
        if (existing) store.patchMessage(root.threadId, existing.id, { text });
        else store.appendMessage(root.threadId, { role: "bot", kind: "text", text, teamReport: true }, key);
        store.patchTask(root.botId, root.threadId, { unread: true });
        return true;
      },
      peerConcurrency: senderId => botTurnLimit(store.bot(senderId), "threadsOpened"),
      // #3461: the orchestrator's panel reads its team work again
      handedOutChanged: (changes) => queueTeamWorkFrames(changes, (frame) => broadcast({ ...frame }), IDENTITY.kind === "perspicax"),
      changed: (groupIds, directThreadIds) => {
        for (const id of groupIds) {
          const group = store.group(id);
          if (group) broadcast({ kind: "group", group: publicGroupState(group) });
        }
        for (const threadId of directThreadIds) {
          settleTrackedRequest(threadId);
          const bot = store.botByThread(threadId);
          if (bot) broadcast({ kind: "bot", bot: wireBot(bot) });
          // #3246: a send's receipt follows its recipient thread
          const sendId = bot ? store.taskByThread(bot.id, threadId)?.openedBy?.delegationId : undefined;
          const sent = sendId ? coordinator.node(sendId) : undefined;
          if (sent) sendReceipts.changed(sent);
        }
        // #1194: when a direct coordination's last node settles, no later
        // turn.completed arrives to release messages parked behind it — the
        // resume turn's own event lands while the source node is still
        // non-terminal. Node changes are that release signal.
        if (directThreadIds.size > 0) drainQueuedSends();
      },
      report: closeReportedWork(store, threadId => coordinator.activeDirect(threadId), (child, parent) => {
        peerReviews.delete(child.id);
        // A one-way send's result, failure and questions stay in its own thread,
        // but a request for the sender goes back to it. A failure says so there.
        if (child.oneWay) {
          // the receiver owns it: a proactive one is woken to tell its person
          if (child.result !== THREAD_DELETED) offerPeerNotice(child, parent);
          // #3246: the sender's receipt settles; a reply "resume" or a request for it wakes it
          if (child.result !== THREAD_DELETED) sendReceipts.settled(child, parent?.threadId, false, requestInReply(child, parent, teammateNames));
          if (child.status === "completed") return;
          if (child.result !== THREAD_DELETED && store.taskByThread(child.botId, child.threadId)) {
            // Named by its runtime id: a restart's recovery finds it was told.
            store.appendMessage(child.threadId, { role: "bot", kind: "activity",
              tool: { name: `Send failed - ${child.result.split("\n", 1)[0]!.slice(0, 180)}`, ok: false, handoffId: child.id } });
          } else if (parent && !parent.groupId && store.taskByThread(parent.botId, parent.threadId)) {
            // Its thread is gone: only the sender's conversation is left to say so.
            const name = store.bot(child.botId)?.name ?? "Teammate";
            store.appendMessage(parent.threadId, { role: "bot", kind: "activity", tool: { name: child.executions === 0
              ? `Send to ${name} failed - its thread was deleted before it could start` : `Send to ${name} failed - its thread was deleted`, ok: false } });
          }
          return;
        }
        // A root a restart ended has no requester to tell but the person: its
        // conversation says why, unless the person stopped it themselves.
        if (!parent) {
          coordinationAccountRetries.delete(child.id);
          endComputerWait(store, parkedSeats, child);
          const followupEnded = followupEndedRoots.has(child.id);
          const followupLine = followupEndedRoots.get(child.id);
          followupEndedRoots.delete(child.id);
          // A route refusal (validate) is the runtime's, never a failure of the
          // turn: nothing internal is drawn in the person's chat (M-20261207-060).
          if (child.outcome === "stopped" || child.outcome === "refused" || (followupEnded && !followupLine)) return;
          // A goal run accounts for its own steps (its card and its lines): a
          // step's root the runtime ended says nothing more in the room.
          if (child.goalRunId) return;
          const room = child.groupId ? store.group(child.groupId) : undefined;
          if (child.groupId ? !room || !store.groupTaskByThread(room.id, child.threadId) : !store.taskByThread(child.botId, child.threadId)) return;
          // Preserve a completed poll root when its peers have finished.
          if (child.status === "completed") return;
          // A restart that found an outward action done ends the turn instead
          // of running it again (contract §5): the line says what was done.
          // Its shape is the failed-turn row's, so Retry (the last row's)
          // re-sends the person's request, as after any failed turn. In a
          // room the line is the member's.
          const cause = followupLine ?? (child.outcome === "interrupted" && child.outcomeDetail ? child.outcomeDetail : child.result);
          const member = room ? store.bot(child.botId) : undefined;
          store.appendMessage(child.threadId, { role: "bot", kind: "activity",
            ...(member ? { from: { botId: member.id, name: member.name, color: member.color } } : {}), tool: failedTurnTool(cause) });
          if (room) store.patchGroup(room.id, { unread: true });
          else store.patchTask(child.botId, child.threadId, { unread: true });
          return;
        }
        // A send with a coordinated return still owns a status receipt. The
        // parent reviews the batch, so this receipt needs no separate wake.
        if (store.taskByThread(child.botId, child.threadId)?.openedBy?.reply === "resume" && !roomHandoffProblem(child, parent)) {
          sendReceipts.settled(child, parent.threadId, true);
        }
        // Achievements (achievements-mastery.ts): a teammate's work handed out
        // from a bot's own conversation settled, for the person it is theirs.
        if (!parent.groupId && !child.groupId) {
          const worker = store.taskByThread(child.botId, child.threadId);
          recordMastery(masteryDelegationFacts({
            person: achievementThreadPerson(parent.threadId),
            sourceThreadId: parent.threadId,
            toBotId: child.botId,
            ok: child.status === "completed",
            id: child.id,
            sourceModel: masteryThreadModel(parent.threadId),
            workerModel: worker?.autoModel?.model ?? worker?.modelSelection?.model ?? store.bot(child.botId)?.modelSelection?.model ?? null,
          }));
        }
        // A one-way notice returns nothing: its result stays in its own
        // thread, and only a failure is marked there (so a restart's recovery
        // cannot send the notice again), never in the sender's conversation.
        if (child.mode === "notify") {
          if (child.status !== "completed" && store.taskByThread(child.botId, child.threadId)) {
            store.appendMessage(child.threadId, { role: "bot", kind: "activity",
              tool: { name: `Send failed - ${child.result.split("\n", 1)[0]!.slice(0, 180)}`, ok: false, ...(child.id ? { handoffId: child.id } : {}) } });
          }
          return;
        }
        // Same-room replies already appear in this conversation.
        if (child.kind === "assignment" && child.status === "completed") return;
        const group = parent.groupId ? store.group(parent.groupId) : undefined;
        if (parent.groupId ? !group || !store.groupTaskByThread(group.id, parent.threadId) : !store.taskByThread(parent.botId, parent.threadId)) return;
        const bot = store.bot(child.botId);
        if (store.messagesFor(parent.threadId).some(m => m.roomRequest?.id === child.id && m.roomRequest.phase === "result")) return;
        const problem = roomHandoffProblem(child, parent);
        // A goal worker's setup refusal already appears in this same room.
        // Match the message this execution recorded; a missing, changed or
        // withheld result still gets its own report below.
        const failureMessageId = goalWorkerTurns.get(child.id)?.failureMessageId;
        if (!problem && child.status !== "completed" && failureMessageId &&
            child.threadId === parent.threadId && child.groupId === parent.groupId &&
            store.messagesFor(parent.threadId).some(message => message.id === failureMessageId &&
              message.role === "bot" && message.kind === "activity" && message.from?.botId === child.botId &&
              message.tool?.ok === false && message.tool.name === failedTurnTool(child.result).name)) {
          if (group) store.patchGroup(group.id, { unread: true });
          return;
        }
        // A withheld result travels with its reason only: the teammate the
        // route no longer admits (hidden, unshared, renamed, out of reach) is
        // not named here, nor its thread's title (isolation between people).
        const shown = problem ? undefined : bot;
        store.appendMessage(parent.threadId, {
          role: "bot", kind: "activity",
          roomRequest: { id: child.id, phase: "result" },
          from: shown ? { botId: shown.id, name: shown.name, color: shown.color } : undefined,
          tool: {
            name: problem ? `Result withheld: ${problem}`
              : child.status === "completed" ? `${bot?.name ?? "Teammate"} replied${child.groupId ? ` · ${store.group(child.groupId)?.name ?? "Room"}` : ""}`
              // A stop's account (turn-outcome.ts) leads with its cause; what
              // the teammate last said, quoted below it, is not a label.
              : `${bot?.name ?? "Teammate"} — ${child.status}: ${child.result.split("\n", 1)[0]!.slice(0, 180)}`,
            ok: child.status === "completed" && !problem,
            // The chip label stays short; the report itself rides along so a
            // phone can show what the teammate said without opening its thread.
            ...(child.status === "completed" && !problem && child.result.trim()
              ? { output: redactSecretsInText(child.result.trim()).slice(0, 2_000) } : {}),
            // how it ended, as data: the apps say it in the reader's language
            ...(!problem && !child.groupId ? { outcome: handoffOutcomeFor(child, store.bot(parent.botId)) } : {})
          },
          ...(child.groupId ? { comm: { groupId: child.groupId, threadId: child.threadId, withBotId: child.botId,
            withName: shown?.name ?? "Teammate", withColor: shown?.color ?? "blue" } }
            : { threadRef: { botId: child.botId, threadId: child.threadId, title: (shown ? store.taskByThread(child.botId, child.threadId)?.title : undefined) ?? "Teammate work" } })
        });
        if (!group && !child.groupId && bot && !problem) noteIncomingHandoffResult(child, bot, store.bot(parent.botId));
        if (group) store.patchGroup(group.id, { unread: true });
        else {
          // fd0c41c04: an ordinary consultation is recorded without calling
          // for the person's attention. A room keeps its visible-room badge;
          // failed or withheld consultations and actual work still need it.
          const markUnread = !child.consult || child.status !== "completed" || Boolean(problem);
          if (markUnread) store.patchTask(parent.botId, parent.threadId, { unread: true });
          const source = store.bot(parent.botId);
          if (source) markTaskContextExternallyUpdated(source, parent.threadId, markUnread);
        }
        return true;
      }),
      // coordinate_bots relay: the teammate's reply IS the answer, so it goes
      // to the person as it is instead of a resume turn that would only say
      // it again (perf parity round 5: one model generation off the path).
      // The "<teammate> replied" chip just above names who said it. A thread
      // a routine, a call or an unattended run owns keeps its resume turn.
      relay: (node, replies) => {
        const bot = store.bot(node.botId);
        const texts = replies.map(reply => redactSecretsInText(reply.result.trim()));
        // A result cut at the runtime's 12 000 characters, or a reply that
        // carried files, is not relayed as is: the requester reviews it.
        const partial = replies.some(reply => reply.result.length >= RELAY_RESULT_MAX ||
          store.activePath(reply.threadId).some(m => m.role === "bot" && m.kind === "text" && m.attachments?.length && m.at >= (reply.startedAt ?? reply.createdAt)));
        if (node.groupId || !bot || !store.taskByThread(node.botId, node.threadId) || isUnattended(bot.id, node.threadId) ||
          directRequestOwners.get(node.threadId)?.voiceCall || !texts.length || texts.some(text => !text) || partial) {
          // the resume turn answers instead, from a clean slate
          if (relayShown.delete(node.threadId)) clearRelayedStream(node.threadId);
          return false;
        }
        relayShown.delete(node.threadId);
        // #2808: in the unified chat the "<teammate> replied" row is hidden,
        // so each relayed reply names its teammate itself, without the line
        // the teammate addressed to the requesting bot.
        replies.forEach((reply, index) => {
          const teammate = store.bot(reply.botId);
          store.appendMessage(node.threadId, {
            role: "bot", kind: "text", text: stripRequesterAddress(texts[index]!, bot.name),
            ...(teammate ? { relayedFrom: { botId: teammate.id, name: teammate.name, color: teammate.color } } : {}),
          });
        });
        const quiet = turnAnswers(node.threadId, { cardContinuation: true, coordination: node }).quiet;
        if (!quiet) {
          const who = [...new Set(replies.map(reply => store.bot(reply.botId)?.name ?? "Teammate"))].join(", ");
          notify(deliverableNotification("delegation-settled", bot, node.threadId, `Results in from ${who}`, { avatarUrl: bot.avatarUrl }));
        }
        store.patchTask(bot.id, node.threadId, { unread: true });
        // #2808: a parallel task that waited on these teammates answers in the
        // conversation it came from with what they said.
        if ((0, liveDeps.pendingParallelTask)(node.threadId)) {
          settleParallelTask(node.threadId, { ok: true, final: true, reply: texts.map(text => stripRequesterAddress(text, bot.name)).join("\n\n") });
        }
        return true;
      },
      run: async (node, resumed, signal, composed: ComposedTurn) => {
        const group = node.groupId ? store.group(node.groupId) : undefined;
        const bot = store.bot(node.botId)!;
        // A root's own turn run again (after a restart, after the person acted
        // on its cards, after a step cap or a seat it could not get): the
        // person's own conversation going on, never internal. Its resume with
        // teammates' results keeps the branch below.
        if (!node.parentId && !group && !resumed) return runRootTurn(node, bot, signal, composed);
        if (!node.parentId && group && !resumed) return runRoomRootTurn(node, group, bot, signal, composed);
        const parent = node.parentId ? coordinator.node(node.parentId) : undefined;
        const accountRetry = !group && resumed ? coordinationAccountRetries.get(node.id) : undefined;
        if (accountRetry) coordinationAccountRetries.delete(node.id);
        const sender = parent ? store.bot(parent.botId) : undefined;
        // The runtime composes the whole brief itself (one envelope, one
        // report, the restart note); the legacy tree leaves that to the host.
        const brief = composed.text;
        const liveRoster = resumed ? undefined : coordinationLiveRosterBlock(bot);
        const turnText = liveRoster ? `${brief}\n\n${liveRoster}` : brief;
        // A room goal's worker (enqueueGoalAssignment): system instructions from
        // the orchestrator, no visible @-request line (speakers stay lead/worker
        // replies only, matching the sequential harness).
        const goalWorker = goalWorkerTurns.get(node.id);
        if (goalWorker) goalWorker.failureMessageId = undefined;
        const systemInstructions = goalWorker?.systemInstructions
          ?? (node.parentId ? coordinationSystemInstructions() : "");
        const request = coordinator.sharedRequest(node);
        if (!goalWorker && !resumed && !store.messagesFor(node.threadId).some(m => m.roomRequest?.id === request.id && m.roomRequest.phase === "request")) {
          store.appendMessage(node.threadId, { role: "bot", kind: "text",
            roomRequest: { id: request.id, phase: "request" },
            from: sender ? { botId: sender.id, name: sender.name, color: sender.color } : undefined,
            text: `${request.botIds.map(id => `@${store.bot(id)?.name ?? "Teammate"}`).join(" ")} ${node.text}`
          });
        }
        if (!goalWorker && !resumed && !group && sender) noteIncomingHandoff(node, bot, sender);
        markInternalTurn(node.threadId);
        // The settle itself is quiet by design: both the delegated turn and
        // this resume are internal, so turn.completed raises neither the unread
        // flag nor a done frame. One chip plus one notification per settle
        // covers the gap; steers land inside the running turn and never add
        // more. Group settles already speak through the room's own flow.
        // The runtime declined to relay (a sibling still at work, a withheld
        // result): this review answers, from a clean stream.
        if (resumed && relayShown.delete(node.threadId)) clearRelayedStream(node.threadId);
        if (resumed && !group && !accountRetry) {
          // A teammate's question resumes it while other work is still out:
          // named as a question, and no "results in" notification.
          const asking = composed.asked ?? [];
          // Named as this conversation may still read each teammate
          // (teammateNameFor): one whose result is withheld is "Teammate", in
          // the chip and in the notification below.
          const children = coordinator.children(node.id);
          const nameOf = (botId: string) => {
            const child = children.find(row => row.botId === botId);
            return child ? teammateNameFor(child, node) : "Teammate";
          };
          const settledFrom = [...new Set(asking.length ? asking.map(nameOf) : children.map(child => teammateNameFor(child, node)))];
          const who = settledFrom.length ? settledFrom.join(", ") : "delegated work";
          store.appendMessage(node.threadId, {
            role: "bot", kind: "activity",
            tool: { name: `${asking.length ? `Resumed with a question from ${who}` : `Resumed with ${who} results`}${node.restart ? " after a restart" : ""}, reviewing`, ok: true }
          });
          // A cut resume running again already sent its notification, and a
          // quiet report's review stays quiet (turnAnswers).
          const quiet = turnAnswers(node.threadId, { cardContinuation: true, coordination: node }).quiet;
          if (node.restart !== "rerun" && !quiet && asking.length === 0) {
            notify(deliverableNotification("delegation-settled", bot, node.threadId, `Results in from ${who}`, { avatarUrl: bot.avatarUrl }));
          }
          if (!node.parentId && !quiet) liveDeps.reviewAnswerThreads.add(node.threadId);
        } else if (node.restart === "rerun" && !group) {
          store.appendMessage(node.threadId, { role: "bot", kind: "activity", tool: { name: "Resuming after a restart", ok: true } });
        }
        // A cut turn running again, a review too, says so where it was asked
        // for. Said as it starts: whether it finishes, its result says.
        if (node.restart === "rerun" && !group && parent && !parent.groupId) store.appendMessage(parent.threadId, { role: "bot", kind: "activity",
          from: { botId: bot.id, name: bot.name, color: bot.color },
          tool: { name: `${bot.name} was cut off by a restart; resuming`, ok: true },
          threadRef: { botId: bot.id, threadId: node.threadId, title: store.taskByThread(bot.id, node.threadId)?.title ?? "Teammate work" } });
        if (sender && parent && isUnattended(sender.id, parent.threadId)) markUnattended(bot.id, node.threadId);
        // A relayed reply streams where the person reads it (coordinate_bots
        // relay): its text deltas are copied to the requester's conversation,
        // and the settled bubble the relay posts replaces them.
        // Mirrored only on a route the requester may read now (the same check
        // the report passes), and one mirror per requester thread at a time.
        const relayTo = !group && !resumed && node.relay && parent && !parent.groupId && !coordinatorValidate(node, parent) &&
          ![...relayStreams.values()].some(stream => stream.to === parent.threadId) ? parent.threadId : undefined;
        const relayStream = relayTo ? { to: relayTo, full: "", sent: "", shown: false } : undefined;
        if (relayStream) relayStreams.set(node.threadId, relayStream);
        if (!group) return new Promise<DirectTurnOutcome>(resolve => {
          let done = false;
          const evidenceSince = Date.now();
          const finish = (outcome: DirectTurnOutcome) => {
            if (done) return;
            done = true; signal.removeEventListener("abort", abort);
            if (relayStream && relayStreams.get(node.threadId) === relayStream) {
              relayStreams.delete(node.threadId);
              // No bubble follows a failed reply or a question for the person:
              // the half stream goes, so the requester's resume does not
              // stream after it.
              if (relayStream.shown && (!outcome.ok || /^\s*NEEDS INPUT:/im.test(outcome.text))) {
                clearRelayedStream(relayStream.to);
                relayShown.delete(relayStream.to);
              }
            }
            // #1818: attach observed tools so done_when tool:… can settle honestly.
            const observed = outcome.evidence ?? turnToolEvidence(node.threadId, evidenceSince);
            resolve({ ...outcome, evidence: observed });
          };
          const abort = () => {
            void interruptDirectThread(bot.id, node.threadId).catch(reportBackgroundError);
            finish({ ok: false, text: "Coordinated work was stopped" });
          };
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) { abort(); return; }
          // A delegated turn speaks for whoever the asking turn spoke for, as an
          // ask_bot hop does; a resume keeps the speaker its thread was admitted
          // with (slice 5: MCP runs as that person, never as nobody or the owner).
          const hopSpeaker = parent && sender ? peerSpeaker(sender.id, parent.threadId) : turnSpeakers.get(node.threadId);
          void startTurn(bot.id, turnText, {
            ...(accountRetry ? { accountRetry } : {}),
            threadId: node.threadId, cardContinuation: true, commsDepth: MAX_COMMS_DEPTH,
            ...(hopSpeaker ? { speaker: hopSpeaker } : {}),
            requestMessageId: directRequestOwners.get(node.threadId)?.generations.has(node.rootId)
              ? directRequestOwners.get(node.threadId)?.messageId : undefined,
            // a card answered in this turn continues the tree's work
            origin: coordinator.node(node.rootId)?.origin ?? OUTSIDE,
            unattended: isUnattended(bot.id, node.threadId),
            coordination: { id: node.id, resumed, settle: finish },
            onDispatchError: error => finish({ ok: false, text: error })
          }).catch(error => finish({ ok: false, text: String(error) }));
        });
        const operation = beginGroupTurnOperation(group.id, node.threadId, [bot.id]);
        const abort = () => { operation.cancelled = true; operation.cancellation.abort(); };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        // Goal workers: the orchestrator already owns groupQueues for this
        // thread and is polling us. Chaining behind it deadlocks; run inline.
        // Ordinary room handoffs keep the queue (they start once the room is
        // free, see host.busy / groupIsWorking).
        const result: GroupTurnOrchestration["result"] = {};
        const orchestration = goalWorker
          ? { roomHandoffId: node.id, resumed, systemInstructions, followMentions: false as const, result,
            onClaimed: goalWorker.onClaimed,
            onFailureRecorded: (messageId: string) => { goalWorker.failureMessageId = messageId; } }
          : { roomHandoffId: node.id, resumed, systemInstructions, turnInstructions: brief, turnNote: composed.note, turnRestartNote: composed.restartNote, liveRoster, followMentions: false as const, result };
        const runRoomTurn = async () => {
          if (operation.cancelled) return;
          const problem = roomHandoffProblem(node, parent);
          if (problem) throw new Error(problem);
          const available = await waitForChatRoomMember(operation, node.threadId, bot);
          if (available !== "run") { result.outcome = "cancelled"; return; }
          await runGroupMemberTurn(group.id, node.threadId, bot.id, MAX_COMMS_DEPTH, new Set(),
            undefined, error => { result.stopReason = error; }, () => operation.cancelled,
            () => groupProviderHandshakeStarted(operation), () => groupProviderHandshakeSettled(operation),
            { claimed: true }, orchestration, operation, 0, node.id);
        };
        const tracked = (goalWorker
          ? runRoomTurn()
          : (groupQueues.get(node.threadId) ?? Promise.resolve()).catch(reportBackgroundError).then(runRoomTurn)
        ).finally(() => {
          signal.removeEventListener("abort", abort);
          finishGroupTurnOperation(group.id, operation);
        });
        if (!goalWorker) groupQueues.set(node.threadId, tracked.catch(reportBackgroundError));
        await tracked;
        const observed = turnToolEvidence(node.threadId, node.startedAt ?? node.createdAt);
        return { ok: result.outcome === "settled", ...(result.outcome === "stalled" ? { stalled: true } : {}),
          text: result.stopReason || result.replyText || result.outcome || "The addressed agent could not run",
          evidence: observed };
      },
      // ── runtime-only hooks (docs/runtime-contract.md §4, §8) ──
      // Display names for the envelope. The person is named only when the
      // profile has a name; otherwise the envelope says "the user". A report
      // or question goes to the requester, which reads the assignee only while
      // the route still admits it (teammateNameFor): a withheld one is
      // "Teammate" in the resume, never its new private name.
      names: (node, parent) => {
        const person = cfg.profile?.name?.trim() || undefined;
        const scope = parent ?? node;
        // A room's conversation is titled by its task, else by the room.
        const thread = scope.groupId
          ? store.groupTaskByThread(scope.groupId, scope.threadId)?.title ?? store.group(scope.groupId)?.name
          : store.taskByThread(scope.botId, scope.threadId)?.title;
        return {
          requester: parent ? store.bot(parent.botId)?.name ?? "Teammate" : person ?? "the user",
          assignee: teammateNameFor(node, parent),
          person,
          thread
        };
      },
      messageOf: (id, threadId) => store.messageById(threadId, id) ?? undefined,
      // A report cut to its reading budget (runtime/envelope.ts) keeps its whole text in the requester's own conversation, where tool_result_read reads it back (review of #5708): never a reason to ask the teammate to redo the work. Under the report's own id when it has one, so each resume that shows it again keeps one entry in place.
      holdReport: (reader, text, id) => {
        const owner = { botId: reader.botId, threadId: reader.threadId };
        return (id ? liveDeps.toolResults.saveAs(owner, id, text) : null) ?? liveDeps.toolResults.save(owner, text);
      },
      // A teammate ended its turn on a question for the person: one card where
      // the work was asked for, both conversations unread, one notification,
      // never more per park. 2026-10-19 (bot quality, cause B): the card holds
      // the whole question (it was cut at 180 characters inside a chip that
      // never showed it) and answers it in place (WireMessage.inputRequest);
      // when the requester's conversation is itself a bot-to-bot one, the
      // conversation the person started the work in gets it too.
      park: (node, question, restored) => postInputRequest(node, question, false, restored),
      ...teammateQuestionHooks(teammateNames, settleInputRequests),
      // 0.8.46: closed without the person. #5037: a default_answer is never
      // their reply, so the cards say expired, not that a default was used.
      unparked: (node, _reason, defaulted) => settleInputRequests(node.threadId, defaulted ? "defaulted" : "expired"),
      remind: (node, question) => postInputRequest(node, question, true),
      // A parked delegation whose conversation was deleted or archived has
      // nowhere left to be answered: closed (at the restart too), so it stops
      // reading as waiting on the person under its requester's turns.
      parkedGone: (node) => {
        if (node.groupId) return false;
        const task = store.taskByThread(node.botId, node.threadId);
        return !task || Boolean(task.archivedAt);
      },
      // The level the target thread really runs with (invariant I6), and when
      // that came down a Primary Bot's chain, the Primary Bot conversation's
      // level. `source` is the requester's node whose parents lead
      // up the chain.
      levelOf: (target, source) => delegatedLevel.levelOf(target, source),
      chiefOf: address => Boolean(store.bot(address.botId)?.chiefOfStaff),
      // A person's cut root never reruns after a follow-up in its thread: that
      // would hand the person's words to a model again, or redo an older
      // request. Otherwise a cut turn that already
      // sent, posted, pushed or paid ends with what it did (contract §5).
      outward: node => {
        const followup = node.parentId || node.groupId ? undefined : followupAtBoot(node.threadId);
        if (followup) {
          followupEndedRoots.set(node.id, followup === "pending" ? TURN_CUT_BY_RESTART : undefined);
          return [followup === "pending" ? "queued follow-up waiting" : "queued follow-up dispatched"];
        }
        return outwardActions(turnRows(node));
      }
    }
  });
  return coordinator;
}

export function buildOriginApprovals({
  createOriginApprovals, store, humanApprovalRoot, coordinator, workOrigin, botForApproval, backgroundCardHome,
  earlierThreadCardHome, relayViaOf, backgroundRelayAllowed, privateThreads, groupVisible, botThreadReadable,
  privateThreadOwner, effectiveBotOwner, withdrawApprovalNotice,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const originApprovals = createOriginApprovals({
    store,
    rootFor: (threadId, message) => humanApprovalRoot(coordinator, threadId, root => Boolean(root.request
      && workOrigin(store.messagesFor(root.threadId).find(row => row.id === root.request)).kind === "user"), botForApproval(threadId, message)?.id)
      ?? backgroundCardHome(threadId, message)
      ?? earlierThreadCardHome(liveDeps.backgroundRelayDeps, botForApproval(threadId, message), threadId, message.card),
    via: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? relayViaOf(bot.id, threadId) : undefined;
    },
    mayRelay: (source, destination, message) => {
      const sourceBot = botForApproval(source, message);
      const sourceRoom = store.groupByThread(source);
      if (!sourceBot || sourceBot.hidden || (!sourceRoom && !store.taskByThread(sourceBot.id, source))) return false;
      // #2915: a background thread's card is also its own person's (a member's
      // MCP conversation on a shared bot), not only its answerer's; the same
      // person reads the source and owns the destination
      return backgroundRelayAllowed(liveDeps.backgroundRelayDeps, sourceBot, source, message.card, {
        readsSource: (person) => sourceRoom ? !privateThreads() || groupVisible(sourceRoom, person) : botThreadReadable(sourceBot, source, person),
        ownsDestination: (person) => {
          const room = store.groupByThread(destination);
          if (room) return (!privateThreads() || groupVisible(room, person))
            && (room.dm ? room.threadId === destination : Boolean(store.groupTaskByThread(room.id, destination)));
          const destinationBot = store.botByThread(destination);
          if (!destinationBot || destinationBot.hidden) return false;
          const destinationTask = store.taskByThread(destinationBot.id, destination);
          if (!destinationTask || destinationTask.archivedAt) return false;
          return privateThreadOwner(destinationTask, effectiveBotOwner(destinationBot)) === person
            && botThreadReadable(destinationBot, destination, person);
        },
      });
    },
    speaker: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined;
    },
    withdraw: (threadId, requestId) => withdrawApprovalNotice(threadId, requestId)
  });
  return originApprovals;
}

export function buildAdminApprovalViews({
  createAdminApprovalViews, store, IDENTITY, adminApprovalEntries, openRequestCardRows, orgAdminPrincipals,
  primaryBotPlace, botForApproval, withdrawApprovalNotice, principals,
}: Record<string, any>) {
  /** #4451: each waiting organization approval as a card in every admin's
   * conversation with their Primary Bot (server/approvals/admin-approval-views.ts),
   * reconciled with the Settings > Organization list on each of its changes. */
  const adminApprovalViews = createAdminApprovalViews({
    store,
    enabled: () => IDENTITY.kind === "perspicax",
    sources: () => (adminApprovalEntries() as Array<{ message: Message; row: { threadId: string; botId: string; botName: string; ownerName?: string; requestedBy?: string } }>)
      .map(({ message, row }) => ({ threadId: row.threadId, message, botId: row.botId, botName: row.botName, personName: row.requestedBy ?? row.ownerName })),
    openRows: () => openRequestCardRows(),
    message: (threadId, messageId) => store.messagesFor(threadId).find((row) => row.id === messageId),
    admins: () => orgAdminPrincipals(),
    home: (principalId, start) => primaryBotPlace(principalId, start)?.threadId ?? null,
    speaker: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined;
    },
    withdraw: (threadId, requestId) => withdrawApprovalNotice(threadId, requestId),
    // a role change, a person marked out or back in, an admin from their first sign-in
    onAdminsChanged: (listener) => {
      principals.onRoleChanged(() => listener());
      principals.onDisabledChanged(() => listener());
      principals.onAdded((person) => { if (person.orgRole === "admin") listener(); });
    },
  });
  return adminApprovalViews;
}

export function buildDesktopViewer({
  createDesktopViewer, isVoiceSocketPath, isTerminalSessionWsPath, isRemoteControlPath, isPageSessionPath,
  SANDBOX_VIEWER_TARGET, IDENTITY, userSandbox, sandboxDesktopTarget, sandboxControlHolds, store,
  actorPrincipalId, effectiveBotOwner, callerCan, vps, SHARED_LOCAL_VM_TARGET, perBotLocalVmTarget,
  localVmMaxInstances, cfg, poolLocalVmTarget, viewerTargetId, localDesktopTarget, perBotLocalVmScreenAllows,
  localVmMode, callerOwnsBot, containerComputerStatus, localVmIdleFor, sessions, localVmTargetForStatus,
  botComputerControlKey, computerControl,
}: Record<string, any>) {
  // viewer manager before installing any revocation callbacks.
  const desktopViewer = createDesktopViewer({
    // voice mode's live call; in-chat terminal WebSocket (server/routes/terminal.ts)
    acceptsUpgrade: (path) =>
      isVoiceSocketPath(path)
      || isTerminalSessionWsPath(path)
      || isRemoteControlPath(path) || isPageSessionPath(path),
    target: (id, auth) => {
      if (id === SANDBOX_VIEWER_TARGET) {
        // The caller's own server environment desktop, never anyone else's.
        const principalId = auth.kind === "session" ? auth.session.principalId?.trim() : "";
        if (IDENTITY.kind !== "perspicax" || !userSandbox || !principalId) return;
        return sandboxDesktopTarget(userSandbox, principalId, (person) => sandboxControlHolds.hold(person));
      }
      if (id.startsWith("vps/")) {
        const botId = id.slice(4);
        if (store.bot(botId)?.cloudBackend !== "vps") return;
        // 2026-10-26: an admin, or the bot's own owner who may run its
        // computer (bots.computer): the VPS is that bot's. Anyone else, no.
        return { key: id, allows: (who: RequestAuth) => {
          if (who.scopes.includes("admin")) return true;
          const current = store.bot(botId);
          const actor = actorPrincipalId(who).trim().toLowerCase();
          return Boolean(current && actor && effectiveBotOwner(current).trim().toLowerCase() === actor && callerCan(who, "bots.computer"));
        }, resolve: async () => {
          const connection = vps.vpsDesktopConnection(botId);
          if (!connection) throw Object.assign(new Error("VPS viewer is not open"), { status: 409 });
          return connection;
        } };
      }
      const targets = [SHARED_LOCAL_VM_TARGET, ...store.bots.map(bot => perBotLocalVmTarget(bot.id)), ...Array.from({ length: localVmMaxInstances(cfg) }, (_, seat) => poolLocalVmTarget(seat))];
      const target = targets.find(target => viewerTargetId(target) === id);
      return target && localDesktopTarget(target, {
        allows: perBotLocalVmScreenAllows(target, () => localVmMode(cfg), store.bots, callerOwnsBot),
        status: target => containerComputerStatus(undefined, undefined, target, { probeDesktop: false }),
        touch: target => localVmIdleFor(target).touch()
      });
    },
    live: auth => auth.kind === "loopback" || sessions.isLive(auth.session.id),
    // A phone paired with this server directly drives a bot's Local VM through
    // this proxy under its control lease (see the local-computer join route).
    // The lease must hold the bot's computer, and that computer must be the
    // desktop being viewed: a lease on one bot opens no other bot's VM.
    lease: (id, botId, controlLeaseId, threadId) => {
      const bot = store.bot(botId);
      if (!bot || (id.startsWith("vps/") ? id !== `vps/${bot.id}` || bot.cloudBackend !== "vps" : viewerTargetId(localVmTargetForStatus(bot.id, threadId)) !== id)) return;
      const key = id.startsWith("vps/") ? bot.id : botComputerControlKey(bot);
      const holds = () => computerControl.ownsLease(key, controlLeaseId);
      return holds() ? holds : undefined;
    }
  });
  return desktopViewer;
}
