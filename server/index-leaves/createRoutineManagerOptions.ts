// @ts-nocheck
/** RoutineManagerOptions options. Pure move from server/index.ts (#5799). */
export type Host = Record<string, any>;

export function createRoutineManagerOptions(getHost: () => Host): any {
  const host = getHost();
  return {
    ...routineManagerOptions0(host),
    ...routineManagerOptions1(host),
  };
}

function routineManagerOptions0(host: Host): any {
  return {
postsEachResult: (run) => host.routineEffectivePostResults(run),
  readiness: (routine, run, mode) => host.checkRoutineReadiness(routine, run, host.routineReadinessDeps, mode),
  prepareTurn: async (run) => {
    // A limit's takeover already chose the model this start runs on
    // (run.limitTakeover, read by startTurn): no second pre-flight move.
    if (!run.threadId || run.limitTakeover) return;
    const bot = host.routineReadinessBot({ botId: run.botId, prompt: run.prompt ?? "" }, run);
    await host.limitFailover.beforeTurn(run.botId, run.threadId, host.routineRunSpeaker(run), bot?.modelSelection);
  },
  engineForRun: (run) => host.routineReadinessEngine({ botId: run.botId, prompt: run.prompt ?? "" }, run),
  checkModel: (botId, model) => host.routineModelRefusal(botId, model),
  checkEffort: (botId, effort, model) => {
    const bot = host.store.bot(botId);
    const instance = bot && host.registry.get(bot.modelSelection.instanceId);
    if (!instance || !bot) return null;
    const decided = host.routineTurnEffort({ effort, botInstanceId: instance.instanceId, turnInstanceId: instance.instanceId,
      takenOver: false, levels: instance.adapter.capabilities.effortLevels,
      option: instance.models.options.find(option => option.id === (model ?? bot.modelSelection.model)) });
    return decided && "ignored" in decided ? `Effort "${effort}" is not offered by this bot's engine for this model.` : null;
  },
  botName: (botId) => host.store.bot(botId)?.name,
  evaluateWatch: (routine, watch) => host.routineWatchEvaluator(routine, watch),
  forgetWatch: (routineId) => host.routineWatchStates.forget(routineId),
  // #2018: "Commentaires des artefacts" (server/claude-artifacts/comments-routine.ts)
  // #3456: the bot's daily brief (server/proactive/brief-routine.ts)
  // #4250 (S8): the end of day and weekly reviews (server/proactive/review-routines.ts)
  // #4250 (S5): a Pulsatrix Flow watch the person turned on (server/proactive/flow-watches.ts)
  evaluateCode: (routine, precheck) => {
    if (precheck.check === "daily_brief") return host.briefRoutineCheck(routine);
    if (precheck.check === host.FLOW_WATCH_CHECK) return host.flowWatches.check(routine);
    // #4250 (S5): the bot's HEARTBEAT.md checklist (server/heartbeat/heartbeat.ts)
    if (precheck.check === host.HEARTBEAT_CHECK) return host.heartbeat.check(routine);
    const review = host.reviewCheckKind(precheck.check);
    return review ? host.reviewRoutineCheck(routine, review) : host.claudeArtifactCommentsCheck(routine);
  },
  languageFor: (routine) => {
    const person = host.IDENTITY.kind === "perspicax" && routine.botId
      ? host.effectiveRunAs({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) })
      : undefined;
    return host.languageOfPerson(person && host.isPrincipalId(person) ? person : undefined);
  },
  timeZoneFor: host.routineWallClockZone,
  emit: (payload) => {
    // 2026-11-04: a dispatch pass refreshes its KPI dashboard, no model turn
    if (payload.kind === "routine.run" && payload.run && typeof payload.run === "object") host.refreshDispatchKpiAfterRun(payload.run as RoutineRun);
    if (payload.kind === "routine" && payload.routine && typeof payload.routine === "object") {
      const wire = host.routineOnWire(payload.routine as Routine);
      host.routineNeedsWatch.noteSent(wire.id, wire.needsPerson);
      host.broadcast({ ...payload, routine: wire });
    } else host.broadcast(payload);
    // #4098: a run that moved may move what its routine needs of the person
    if (payload.kind === "routine.run" || payload.kind === "routine.deleted") host.routineNeedsWatch.touch();
  },
  ...(host.IDENTITY.kind === "perspicax" ? {
    admit: host.routineAdmission,
    memoryHint: host.routineMemoryHint,
    onSuspended: host.routineSuspended,
    onResumed: (routine: Routine) => host.routineAudit("routine.resumed", host.effectiveRunAs(routine), { routine })
  } : {}),
  // #4250 (S7): the person's last answers to the routine's keyed cards
  answersNote: (run) => host.routineAnswersNote(run),
  teammatesContinue: (threadId) => host.coordinator.awaitsTeammates(threadId),
  // 2026-11-01: a run ends as its teammates' work did (server/routines/routines.ts settleCompleted).
  handedOutOutcome: (threadId, since) => {
    const outcome = host.coordinator.handedOutOutcome(threadId, since);
    return outcome && {
      ...outcome,
      failed: outcome.failed.map(({ botId, ...rest }) => ({ name: host.store.bot(botId)?.name ?? "A teammate", ...rest })),
      ...(outcome.handed ? { handed: outcome.handed.map((entry) => ({ ...entry, ...(host.store.bot(entry.botId)?.name ? { name: host.store.bot(entry.botId)!.name } : {}) })) } : {}),
    };
  },
  // 2026-11-01: a running run whose turn is gone ends as lost (server/routines/routines.ts endLostTurns).
  // Read lazily at tick time; a value declared later in this module still
  // initializing counts as alive, never as lost.
  turnAlive: (botId, threadId) => {
    try {
      return host.threadBusy(botId, threadId) || host.pendingComputerResumes.has(threadId) || host.coordinator.awaitsTeammates(threadId) || host.coordinator.activeDirect(threadId);
    } catch {
      return true;
    }
  },
  // 2026-11-03: a question card that outlives the turn holds the run (routines.ts turn.completed)
  // #4528: a permission card too, so the run waiting on it outlives a restart
  awaitsPerson: (threadId) => host.awaitsPersonOnCard(threadId),
  cardRaisedSince: (threadId, since) => (host.askReplacedAt.get(threadId) ?? -Infinity) >= since
    || host.store.messagesFor(threadId).some((message) => message.kind === "options" && message.at >= since && Boolean(message.card)),
  // 2026-11-08 (QA 0.8.66 F4): the card the bot announced is drawn for real
  // #4205: a cancelled or superseded run's question cards are closed
  closeRunCards: (threadId, since, roomCards) => {
    host.retireThreadQuestions(threadId, { since });
    // #4219: the cards the run drew in its source room, those exactly
    for (const card of roomCards ?? []) host.retireThreadQuestions(card.threadId, { messageId: card.messageId });
  },
  raiseClaimedCard: (threadId, claim, card) => {
    // #4205: one card per separate ask, each with its own choices (the pinned card pages them)
    // #4233: a repeating routine's run raises them holding nothing, each
    // keyed by its text: the same ask in the next run replaces its pending
    // card in place (#4205 keys), never a second card nor a second ring
    // #5025: an ask an open card of the bot for the person already
    // carries (same ask, same ticket, this trigger's earlier run) draws nothing
    const owning = host.store.botByThread(threadId);
    const keys = owning && card?.noHold ? host.askKeysFor(owning, threadId, threadId) : null;
    return host.raiseClaimedAsks(threadId, host.redactSecretsInText(claim), card, {
      open: () => (owning ? host.openCardsForClaim(owning, threadId, card?.earlierThreads ?? []) : []),
      keys: keys && {
        find: (key) => keys.find(key, () => true),
        remember: keys.remember,
        patch: (cardThreadId, messageId, next) => Boolean(host.store.patchMessage(cardThreadId, messageId, { card: next })),
      },
      raise: (choice) => host.raiseHarnessQuestion(threadId, choice, "output"),
    });
  },
  hasPendingDelegations: (threadId) => host.coordinator.awaitsTeammates(threadId) ||
    [...host.delegationWatch.values()].some((watch) => watch.sourceThreadId === threadId) ||
    host.pendingDelegationWakes.has(threadId),
  handedOffWorkLive: (threadId) => host.coordinator.outstandingDirect(threadId).length > 0 ||
    [...host.delegationWatch.values()].some((watch) => watch.sourceThreadId === threadId) || host.pendingDelegationWakes.has(threadId),
  botState: host.unattendedDispatchState, botPresent: (botId) => Boolean(host.store.bot(botId)),
  // A bot run's failed turn, read by the usage-limit failover before the run
  // fails (server/limit-failover-host.ts routineLimit): which engine really
  // refused, and who takes the run over now.
  usageLimit: (run, failure, facts, takeover) => run.threadId
    ? host.limitFailover.routineLimit({ threadId: run.threadId, cause: failure, stopReason: facts.stopReason, takeover })
    : null,
  onTriggerRoutineRemoved: (routine) => { host.webhooks.removeOwnedRoutine(routine.id); },
  onTriggerRoutineUpdated: (routine) => {
    // 2026-10-29: a routine switched to "When a webhook arrives" in the app
    // gets its webhook here (idempotent when it already has one).
    host.bindOwnedTrigger(routine);
    host.webhooks.syncOwned({
      id: routine.id,
      name: routine.name,
      prompt: routine.prompt,
      botId: routine.botId,
      runOn: routine.runOn,
      enabled: routine.enabled,
      ...(host.ownedTriggerOf(routine.schedule).github ? { github: host.ownedTriggerOf(routine.schedule).github } : {}),
      ...(host.ownedTriggerOf(routine.schedule).perspicax ? { perspicax: host.ownedTriggerOf(routine.schedule).perspicax } : {})
    });
  },
  goalState: (groupId, coordinatorBotId) => {
    const group = host.store.group(groupId);
    const coordinator = host.store.bot(coordinatorBotId);
    if (
      !group ||
      group.dm ||
      !coordinator ||
      coordinator.hidden ||
      !group.memberIds.includes(coordinator.id)
    ) {
      return "missing";
    }
    return host.groupIsWorking(group) || coordinator.busy ? "busy" : "ready";
  },
  createTask: (botId, title, activate = false, run) => {
    // Private threads: the run's thread is the person it runs as (else the bot owner's).
    // Tagged from its first instant (2026-10-28), in the very frame that
    // announces it (2026-11-03): an execution task untagged even for one
    // frame is the newest plain thread, which the one-conversation rule
    // (shared/single-stream.ts) takes for the person's conversation, and the
    // chat on screen followed it and came back. syncRoutineRunToSource keeps
    // the tag; a person writing in it later still promotes it.
    // #4711: on the model the person's conversation shows (its chip), never an older one.
    const task = host.store.createTask(botId, title, activate, undefined, undefined, undefined, host.privateThreads() && run?.runAs ? run.runAs : undefined,
      host.runTaskModelFor(botId, run), false, undefined, false, undefined, run && !activate ? run.id : undefined);
    // On a Cloud home a run's conversation is opened, like its results
    // conversation, by whoever wrote the routine: a run of one that is
    // nobody's is confined to a folder of its own, never the bot's project.
    // A webhook's run is the owner's: only their own devices can create,
    // edit or rotate a webhook, so it works at the bot's own level, in its
    // folder, as on the desktop. Its payload still never reaches the lent
    // Mac: cloud-lending.ts refuses every webhook run by its trigger.
    // The store's frame announces it. A run's task that stays in the
    // background leaves the open thread alone, so that frame carries no
    // transcript: a whole thread on every scheduled run once passed the phone
    // sidecar's 4 MiB event ceiling and ended the stream (an earlier note).
    return task;
  },
  // Pre-warm (server/threads/thread-prewarm.ts): a scheduled bot run's engine starts
  // PREWARM_ENGINE_LEAD_MS ahead in the task its run will take, with the
  // run's own speaker and place, so the run is not a cold start.
  reserveTask: (botId, title, run) => {
    // hidden like a run's task until the run takes it (then tagged with its
    // run), from the frame that announces it (createTask above)
    const task = host.store.createTask(botId, title, false, undefined, undefined, undefined, host.privateThreads() && run.runAs ? run.runAs : undefined,
      host.runTaskModelFor(botId, run), false, undefined, false, undefined, `${host.RESERVED_RUN_PREFIX}${run.routineId}`);
    if (!task) return null;
    return task;
  },
  claimReservedTask: (botId, threadId, runId) => {
    // tagged with its run at once, so it never shows as a conversation
    if (host.store.taskByThread(botId, threadId)?.routineRunId?.startsWith(host.RESERVED_RUN_PREFIX)) host.store.patchTask(botId, threadId, { routineRunId: runId });
  },
  releaseReservedTask: (botId, threadId) => {
    host.threadPrewarm.cancel(threadId);
    const task = host.store.taskByThread(botId, threadId);
    if (!task || !task.routineRunId?.startsWith(host.RESERVED_RUN_PREFIX) || host.store.messagesFor(threadId).length > 0 || host.threadBusy(botId, threadId)) return;
    host.store.deleteTask(botId, threadId);
  },
  prewarmEngine: (routine, _dueAt, threadId) => {
    if (routine.target !== "bot") return;
    const outcome = host.prewarmThread(routine.botId, threadId, `routine:${routine.id}`, {
      speaker: host.routineRunSpeaker({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) }),
      runOn: routine.runOn ?? "maus",
      automationSource: "schedule"
    }, host.PREWARM_ENGINE_LEAD_MS + 3 * 60_000);
    if (outcome === "started") console.log(`[prewarm] routine ${routine.id}: engine warming`);
  },
  // 2026-10-22: ordinary routines never join the person's conversation (their
  // instructions would show there as their message): they run in a hidden
  // task and report at the end. Wait follow-ups are the exception: they work
  // in the ask chat (waitRunChat). sameConversation reuses the previous run's
  // hidden task (reports still land in the bot's one chat).
  joinConversation: (run) => {
    if (run.eventSource === "wait") return host.waitRunChat(run, host.directChatOf, false);
    if (run.sameConversation) return host.continuedConversation(host.routines?.listRuns() ?? [], run, (threadId) => Boolean(host.store.taskByThread(run.botId, threadId)));
    return null;
  },
  // A run joining a conversation that is working waits for it (queued).
  threadBusy: (botId, threadId) => host.threadBusy(botId, threadId),
  // #1516 (2026-10-28): a team goal works in the room's own visible
  // conversation, where its people read the goal, the bots' work and the
  // result, like any message in the room. Never a hidden task of its own.
  createGoalTask: (groupId) => {
    const group = host.store.group(groupId);
    return group && !group.dm ? { threadId: group.threadId } : null;
  },
  // 2026-10-15: "Disabled · 5 routines" in the conversation the change came
  // from (server/routines/routine-chat-events.ts); each viewer sees their own.
  onEnabledChanged: (routine, change) => {
    if (routine.botId) host.pageDataWatch.botChanged(routine.botId);
    if (!host.threadStillExists(change.threadId)) return;
    host.recordRoutineToggle(host.store, {
      threadId: change.threadId,
      action: change.enabled ? "enabled" : "disabled",
      atMessageId: change.messageId,
      routine: {
        id: routine.id,
        name: routine.name,
        ...(routine.botId ? { botId: routine.botId } : {}),
        ...(routine.groupId ? { groupId: routine.groupId } : {}),
        ...(routine.runAs ? { runAs: routine.runAs } : {})
      }
    });
  },
  // 2026-10-21 "Created/Updated/Deleted routine · <name>" in the
  // conversation a bot's routine change came from (server/routines/routine-chat-events.ts).
  onRoutineChanged: (routine, change) => {
    if (routine.botId) host.pageDataWatch.botChanged(routine.botId);
    if (!host.threadStillExists(change.threadId)) return;
    host.recordRoutineChange(host.store, {
      threadId: change.threadId,
      action: change.action,
      atMessageId: change.messageId,
      routine: {
        id: routine.id,
        name: routine.name,
        ...(routine.botId ? { botId: routine.botId } : {}),
        ...(routine.groupId ? { groupId: routine.groupId } : {}),
        ...(routine.runAs ? { runAs: routine.runAs } : {})
      }
    });
  },
  isResultsThread: (botId, threadId) => {
    const bot = host.store.bot(botId);
    const task = host.store.taskByThread(botId, threadId);
    // Private threads: a routine reports only into a thread of the person
    // setting it up, never into someone else's conversation.
    return Boolean(bot && !bot.hidden && task && !task.routineRunId && task.confidential !== true && host.botThreadReadable(bot, threadId, host.scopedThreadViewer(), "thread.post"));
  },
  resolveResultsThread: (routine, forceNew) => {
    // Every run reports into the routine's bot's main thread, wherever the
    // routine was made (chat, editor, API, or a teammate's request), asked
    // again for each run so results follow the person. A run still executes
    // in its own hidden task, which Run logs and Open run use.
    // 2026-10-29 (maintainer: "we are in a unified chat"): no thread of the
    // routine's own wins over the one conversation any more, a chosen one
    // ("Post results to", gone) included. Only a routine that may not
    // report there (a Cloud guest's) keeps a results thread of its own.
    // Private threads (organization server): a run that acts for a person
    // reports into a thread of theirs, never the bot's main thread.
    const runAs = host.privateThreads() && routine.runAs ? routine.runAs : undefined;
    const bot = host.store.bot(routine.botId);
    const chosen = !forceNew && routine.resultsThreadId && bot && !bot.hidden
      ? host.store.taskByThread(bot.id, routine.resultsThreadId) : undefined;
    // An automatic "<name> · Results" thread is never the person's
    // conversation (2026-10-22): marked once, as markRoutineResultsThreads
    // does at startup, so the one-conversation rule never takes it for the
    // newest topic.
    if (chosen && bot && host.legacyResultsThread(routine.name, chosen) && chosen.routineResults !== true && !chosen.routineRunId) {
      host.store.patchTask(bot.id, chosen.threadId, { routineResults: true });
    }
    // On a Cloud home a routine reports only where its writer may write: a
    // guest's (or nobody's) keeps a results conversation opened as theirs.
    const opener = undefined;
    // 2026-10-22 ("everything should be unified in a single chat
    // page"): a run for a person reports into their own conversation with
    // the bot, the one they last wrote in, not a "<name> · Results" thread.
    // A person with no conversation with this bot yet gets theirs, as
    // opening the bot would start it.
    // 2026-10-28: the one conversation (conversationThreadFor, the rule the
    // desktop and the phone read), never a thread nobody looks at.
    const main = bot && !bot.hidden ? (runAs ? host.personMainThread(bot, runAs) ?? host.ensureViewerThread(bot, runAs) : host.botMainThread(bot.id) ?? host.startConversationFor(bot)) : undefined;
    const mainAllowed = main && !host.store.isConfidentialThread(main);
    const keepChosen = chosen && !mainAllowed && !chosen.routineRunId && chosen.confidential !== true;
    if (keepChosen) return { threadId: chosen.threadId };
    if (mainAllowed) return { threadId: main, main: true };
    if (!runAs) return undefined;
    const threadId = host.store.createTask(routine.botId, `${routine.name} · Results`, false, undefined, undefined, undefined, runAs)?.threadId;
    // never a segment of the single stream nor a row under the bot
    if (threadId) host.store.patchTask(routine.botId, threadId, { routineResults: true });
    if (threadId && opener) host.threadStarters.set(threadId, opener);
    return threadId ? { threadId } : undefined;
  },
  // Those versions saved it only where a routine might report into the main
  // thread: never one someone else opened, which a guest's routine's own
  // results conversation is.
  frozenResultsThread: (botId, threadId) => host.wasOldestThread(host.store.tasks(botId), threadId) && !host.cloudGuestOpened(threadId),
  discardResultsThread: (botId, threadId) => {
    const task = host.store.taskByThread(botId, threadId);
    if (task && !task.busy && !task.routineRunId && host.store.messagesFor(threadId).length === 0) {
      host.store.deleteTask(botId, threadId);
      host.handoffs.forget(threadId);
    }
  },
  startTurn: async (botId, threadId, prompt, runOn, triggerSource, onDispatchError, run) => {
    await host.startTurn(botId, prompt, {
      threadId, runOn, automationSource: triggerSource, onDispatchError,
      // Slice 6: a routine speaks as the person it runs as (D5).
      ...(run ? { speaker: host.routineRunSpeaker(run) } : {})
    });
  },
  startGoal: async (groupId, threadId, prompt, coordinatorBotId, runId, _onDispatchError, run) => {
    host.startGroupTurn(groupId, prompt, undefined, undefined, "goal", undefined, {
      threadId,
      goalCoordinatorBotId: coordinatorBotId,
      goalRunId: runId,
      // The goal reads in the room as written by the person it runs as.
      ...(run ? host.routineGoalSender(run) : {})
    });
  }
  };
}

function routineManagerOptions1(host: Host): any {
  return {
interruptTurn: async (botId, threadId) => {
    host.videoGenerations.cancelThread(threadId, botId);
    const bot = host.botForThread(botId, threadId);
    host.pendingDelegationWakes.delete(threadId);
    // A cancelled, timed-out or orphaned run is a Stop for its runtime work
    // too (lot 3): work never started is dropped, a teammate already at work
    // still reports, and nothing resumes the run's thread. Its turn may be
    // over already (the run waits on that work), so the interrupt below
    // would not reach it.
    if (!host.store.groupByThread(threadId)) host.noteTeammatesLeftRunning(threadId, host.coordinator.stopAwaitingDirect(threadId, "The routine run was stopped"));
    host.cancelDirectTurnDispatch(botId, threadId);
    host.revokeInternalCapabilitiesForThread(threadId);
    // The person stopped the run: as with a chat's Stop, its node stops
    // being awaited (work that never started is dropped, a teammate mid-turn
    // finishes and reports, nothing resumes the stopped run) and the cards
    // it parked on offer no action any more (decision 4).
    host.stopParkedCards(threadId);
    host.noteTeammatesLeftRunning(threadId, host.coordinator.stopAwaitingDirect(threadId));
    try {
      await host.runningTurnInstance(bot, threadId)?.adapter.interruptTurn(threadId);
    } finally {
      host.closeOpenApprovals(threadId);
    }
  },
  // Pausing a routine that waits on the person: leave a turn the person typed
  // in that conversation running (#5590).
  personTurn: (threadId) => host.turnStartFor(threadId) === "person",
  interruptGoal: host.interruptRoutineGroupGoal,
  onRunChanged: (run) => {
    if (run.botId) host.pageDataWatch.botChanged(run.botId);
    if (run.verifiesRunId && !run.problems && (run.status === "completed" || run.status === "nothing_to_report")) {
      host.recordInvestigationRecovery(run.verifiesRunId, run);
    }
    host.investigationTurns.changed(run);
    if (!host.investigationReportsFailure(run)) host.syncRoutineRunToSource(run);
    host.routineCheckFollowUps.runChanged(run);
    // #4528: by its run, so another wake of the bot keeps its own events
    if (run.proactive && run.status === "completed") host.proactiveWaker.noteWakeSucceeded(run.botId, run.id);
    // #4621 review: every other end of a wake settles its events too
    else if (run.proactive && host.proactiveWakeEndedOtherwise(run)) host.proactiveWaker.noteWakeEnded(run.botId, run.id);
    if (run.proactive) host.proactiveMetrics.noteRun(run);
    void host.botEventSubscriptions.publish(run);
    if (run.webhookId === host.REACH_TEAMS_WEBHOOK) void host.reachMeTeams?.runChanged(run);
  },
  onRunRequeued: (run) => {
    if (!run.threadId) return;
    host.pendingDelegationWakes.delete(run.threadId);
    // Its runtime work too (lot 3): work never started is dropped, a teammate
    // already at work reports, and nothing resumes the run it was for.
    if (!run.groupId) host.coordinator.stopAwaitingDirect(run.threadId, "The routine run starts again");
  },
  onRunNotice: (run, notice) => {
    if (host.investigationReportsFailure(run)) return;
    // #3130: a run blocked or skipped at pre-flight says why in the bot's chat
    // with the person. The same line already last in that chat is not
    // repeated (a frequent routine signed out for hours stays one line).
    for (const id of notice.threadIds) {
      try {
        const last = host.store.activePath(id).at(-1);
        if (last?.role === "bot" && last.kind === "text" && last.text === notice.text) continue;
        host.store.appendMessage(id, { role: "bot", kind: "text", text: notice.text });
      } catch (error) {
        host.reportBackgroundError(error);
      }
    }
  },
  onRunFailed: (run, alert) => {
    // 2026-11-05 (perspicax#880): a failed wake backs the bot's next wake
    // off. Who is told is the streak's rule below, a wake's as any run's.
    if (run.proactive && run.status === "failed" && run.error !== host.ROUTINE_RESTARTED) host.proactiveWaker.noteWakeFailed(run.botId, run.id);
    // #3695, #3990: a routine says a failure once, at the run of its streak
    // that tells the person (routineProblemToldAt: the third in a row,
    // whatever its schedule, then again only when its error changes; owner
    // rule 2026-11-18; its one summary card), and a pause of its own as always;
    // the runs before stay in its run list.
    if (host.routines) alert = host.routines.problemAlert(run, alert);
    if (run.threadId) {
      host.pendingDelegationWakes.delete(run.threadId);
      // A run a restart failed takes its teammates' work with it, before any
      // of it runs again: its results have nowhere to go, and the person is
      // told once, here, not again by a resume in the run's hidden thread.
      if (run.error === host.ROUTINE_RESTARTED) {
        if (run.groupId) host.coordinator.cancelRoom(run.groupId, run.threadId, run.error);
        else host.coordinator.cancelDirect(run.threadId, run.error);
      } else if (!run.groupId) {
        // Any other failure (a usage limit, a refused turn): the run's own
        // request stops awaiting its teammates as a Stop does, so no resume
        // lands in a failed run; a rerun of the routine asks again.
        host.coordinator.stopAwaitingDirect(run.threadId, run.error ?? "The routine run failed");
      }
    }
    const bot = host.store.bot(run.botId);
    // null: the owner was already told about this cause for this bot.
    if (!bot || host.investigationReportsFailure(run)) return;
    // Pre-flight can refuse before an execution thread exists. Keep the
    // payer's actionable card and its audience on the existing results thread.
    if (host.IDENTITY.kind === "perspicax" && run.status === "blocked" && run.readiness?.some(check => check.code === "engine_signed_out")) {
      const routine = host.routines?.getRoutine(run.routineId);
      const planned = routine ? host.routineReadinessBot(routine, run) ?? bot : bot;
      const instance = host.registry.get(planned.modelSelection.instanceId);
      const refusal = instance && host.orgEngineRefusal(planned, instance, host.routineRunSpeaker(run), planned.modelSelection.model);
      const threadId = run.threadId ?? run.resultsThreadId ?? run.sourceThreadId;
      if (instance && refusal && threadId) {
        const engine = host.engineDisplayName(instance);
        const access = host.accessCardFor(planned, refusal, engine);
        host.store.appendMessage(threadId, { role: "bot", kind: "access", access });
        if (alert !== null) host.tellPerson(host.routineRunPerson(run, bot), {
          key: `run-access:${run.id}`, kind: host.ROUTINE_RUN_SIGNAL_KIND, bot: bot.id,
          notification: { notification: host.deliverableNotification("turn-failed", bot, threadId, host.engineAccessNotice(refusal.reason, engine, refusal), { avatarUrl: bot.avatarUrl }), access, routineRunId: run.id },
        });
        console.error(`[routine] bot=${bot.id} refused: ${refusal.reason}${refusal.cause ? `/${refusal.cause}` : ""} (${instance.instanceId})`);
        return;
      }
    }
    if (alert === null) return;
    const said = alert?.detail ?? run.error;
    const detail = run.status === "blocked" && alert ? alert.detail : said ? `${run.routineName}: ${said}` : run.routineName;
    const notificationBot = host.routineSourceOwner(run)?.bot ?? bot;
    // A proactive wake or a webhook run is not "a routine": the title says which run failed.
    const runKind = run.proactive ? "proactive" as const : run.webhookId ? "webhook" as const : "routine" as const;
    const blocked = run.status === "blocked";
    const title = blocked ? host.routineRunTitle(notificationBot.name, run, "blocked") ?? "Routine blocked" : host.routineRunTitle(notificationBot.name, run, "failed");
    // #4250: told once per run and status, a restart included
    const room = host.IDENTITY.kind === "perspicax" && run.threadId ? host.store.groupByThread(run.threadId) : undefined;
    const audience = host.isRoom(room) ? host.roomIncidentAudience(host.getLeafHost(), room, host.effectiveRunAs(run)) : undefined;
    const notice = host.deliverableNotification(blocked ? "routine-deferred" : "routine-failed", notificationBot, host.routineSourceThread(run) ?? run.threadId ?? bot.threadId, detail, title ? { title } : {});
    for (const person of audience ?? [host.routineRunPerson(run, notificationBot)]) {
      host.tellPerson(person, {
        key: host.signalKeys.runProblem(run.id, run.status), kind: host.ROUTINE_RUN_SIGNAL_KIND, bot: notificationBot.id, ...(title ? { label: title } : {}),
        notification: { notification: audience && notice ? { ...notice, audience: [person] } : notice },
      });
    }
    // 2026-10-30: the bot may look into its own failed run (never a failed wake of its own)
    // 2026-11-01: nor a restart's cut or a missed occurrence (runFailureWakesBot)
    if (host.runFailureWakesBot(run)) host.offerProactive({
      botId: bot.id, source: "run", key: `run:${run.id}`, failed: true,
      label: `${run.webhookId ? "Webhook run" : "Routine"} failed: ${host.redactSecretsInText(run.routineName).slice(0, 80)}`,
      detail: `Run ${run.id} of "${host.redactSecretsInText(run.routineName)}" failed: ${host.redactSecretsInText(said ?? "no reason given")}`,
      // a failed wake never re-wakes; a failed routine carries its runAs
      // into the wake (person isolation on shared org bots)
      ...(run.proactive ? { ownWake: true, hops: run.proactive.hops } : { hops: 0 }),
      ...(run.runAs && !run.proactive ? { runAs: run.runAs } : {})
    });
    host.reportIncident({ kind: "routine-failed", bot, threadId: run.threadId ?? bot.threadId, detail, title: host.redactSecretsInText(host.routineIncidentTitle(notificationBot.name, run)), routine: { routineId: run.routineId, ...(run.runAs ? { runAs: run.runAs } : {}) }, run: runKind });
  },
  onRunDeferred: (run, alert) => {
    const bot = host.store.bot(run.botId);
    if (!bot) return;
    // [D-20261207-080] the account card is the one notice for this person and
    // account. A usage limit still uses its own alert.
    if (host.namesEngine(bot.modelSelection) && host.accountCardCoversRoutineAlert(alert?.detail)) {
      const person = (host.effectiveBotOwner(bot) || "").trim().toLowerCase() || "server";
      if (host.signInCards.pendingKeyed(host.engineFallbackKey(bot.modelSelection.instanceId), person)) return;
    }
    const minutes = run.deferredAt != null && run.deferredNoticeAt != null
      ? Math.max(1, Math.round((run.deferredNoticeAt - run.deferredAt) / 60_000))
      : null;
    const detail = `${host.redactSecretsInText(run.routineName)}: ${alert?.detail ?? `target busy${minutes != null ? ` for ${minutes} minutes` : ""}`}`;
    const notificationBot = host.routineSourceOwner(run)?.bot ?? bot;
    // A waiting proactive wake or webhook run (a limit's reset, a busy target) is not "a routine" either.
    const title = host.routineRunTitle(notificationBot.name, run, "waiting");
    // #4250: the same words for the same run are told once
    host.tellPerson(host.routineRunPerson(run, notificationBot), {
      key: `run-deferred:${run.id}:${host.signalWordsTag(detail)}`, kind: host.ROUTINE_RUN_SIGNAL_KIND, bot: notificationBot.id, ...(title ? { label: title } : {}),
      notification: { notification: host.deliverableNotification("routine-deferred", notificationBot, host.routineSourceThread(run) ?? bot.threadId, detail, title ? { title } : undefined) },
    });
  },
  engineReconnect: {
    botDriver: (botId) => {
      const bot = host.store.bot(botId);
      if (!bot || !host.namesEngine(bot.modelSelection)) return null;
      const driver = host.registry.cliTarget(bot.modelSelection.instanceId)?.driverKind;
      return driver && host.isLoginDriver(driver) ? driver : null;
    },
    payer: (botId) => {
      const bot = host.store.bot(botId);
      return bot ? host.effectiveBotOwner(bot) || null : null;
    },
    // #2384: a bot's own account; a person-level check: any of their accounts
    expired: (principalId, driver, botId) => {
      if (!host.engineLogins) return false;
      const bot = botId ? host.store.bot(botId) : undefined;
      if (bot && host.namesEngine(bot.modelSelection)) return host.engineLogins.expired(principalId, driver, "primary", bot.modelSelection.instanceId);
      return host.engineLogins.expiredAny(principalId, driver);
    },
    onAheadNotify: (principalId, detail, routineNames, engineName, botIds) => {
      // #4233: the bot whose routine is due first, on the engine that expired
      const onEngine = (candidate: BotRecord) => {
        if (!host.namesEngine(candidate.modelSelection)) return false;
        const driver = host.registry.cliTarget(candidate.modelSelection.instanceId)?.driverKind;
        return Boolean(driver && host.LOGIN_ENGINE_LABEL[driver as keyof typeof LOGIN_ENGINE_LABEL] === engineName);
      };
      const bot = botIds.map((id) => host.store.bot(id)).find((candidate): candidate is BotRecord => Boolean(candidate && onEngine(candidate)))
        ?? host.store.bots.find((candidate) => host.effectiveBotOwner(candidate) === principalId && onEngine(candidate))
        ?? host.store.bots.find(onEngine);
      if (!bot || !host.namesEngine(bot.modelSelection)) return;
      const names = routineNames.slice(0, 3).map((name) => host.redactSecretsInText(name)).join(", ");
      const more = routineNames.length > 3 ? ` (+${routineNames.length - 3} more)` : "";
      // #4233: the same keyed card as a backup taking the engine's place:
      // one card and one ring for this person and engine, whichever comes first
      try {
        host.engineFallbackCards.raiseAhead({
          botId: bot.id, ...(bot.name ? { botName: bot.name } : {}), ownerPrincipalId: host.effectiveBotOwner(bot), payerPrincipalId: principalId,
          threadId: host.botMainThread(bot.id) ?? bot.threadId,
          engine: { engine: bot.modelSelection.instanceId, name: engineName },
          detail, text: `${detail}${names ? ` Due soon: ${names}${more}.` : ""}`, title: `Reconnect ${engineName} before routines run`,
        });
      } catch (error) {
        console.error(`routine: reconnect card could not be written: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  },
  // 2026-10-16: "Only when I'm here" (server/routines/routine-away.ts): the routine's
  // person's presence on an organization server, the page's beat on a solo one.
  presence: (routine) => host.routineAwayVerdict(host.effectiveRunAs(routine)),
  onAwaySkipsReported: (routine, skips) => {
    const bot = host.store.bot(routine.botId);
    if (!bot) return;
    const detail = host.awaySkipsDetail(host.redactSecretsInText(routine.name), skips);
    host.tellPerson(host.routineProblemPerson(routine), {
      // #4250: once per away period, the next one is told again
      key: host.signalKeys.awaySkips(routine.id, skips), kind: host.ROUTINE_RUN_SIGNAL_KIND, bot: bot.id,
      notification: { notification: host.deliverableNotification("routine-deferred", bot, bot.threadId, detail, { title: "Routines skipped while you were away" }) },
    });
  },
  // #4250: owner and engine sign-in notices, in the person's signal ledger
  signals: host.signalLedger,
  personOf: (who) => {
    if (who.runAs) return who.runAs;
    const bot = host.store.bot(who.botId);
    return bot ? host.effectiveBotOwner(bot) || undefined : undefined;
  }
  };
}
