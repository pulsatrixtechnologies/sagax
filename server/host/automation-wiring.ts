// @ts-nocheck

export function buildOpenCardsRecheck({
  OpenCardsRecheck, store, agentConversationFor, CARD_CHECK_CALLER, CARD_CHECK_CONVERSATION_ROWS, threadBusy,
  personSpeaker, botmailConfined, startTurn,
}: Record<string, any>) {
  /** #4438: when the person opens their waiting cards, the asking bot
   * re-checks the ones whose facts are older than its last check, in a quiet
   * turn of its own conversation for this (an outside caller's conversation,
   * silent for the person): it closes with one line the ones already done and
   * asks again the ones whose facts changed (widgets/open-cards-recheck.ts). */
  const openCardsRecheck = new OpenCardsRecheck({
    now: () => Date.now(),
    start: (botId, person, prompt, setOff) => {
      const bot = store.bot(botId);
      if (!bot || bot.hidden) return false;
      // the bot's conversation for these checks, a fresh one once it has grown
      // (its context never keeps growing with every check)
      const kept = agentConversationFor(bot, person, CARD_CHECK_CALLER, false, setOff);
      const threadId = kept && store.messagesFor(kept).length < CARD_CHECK_CONVERSATION_ROWS ? kept : agentConversationFor(bot, person, CARD_CHECK_CALLER, true, setOff);
      if (!threadId || threadBusy(bot.id, threadId)) return false;
      const speaker = personSpeaker(person); botmailConfined.setOff(setOff, threadId);
      void startTurn(bot.id, prompt, { threadId, cardContinuation: true, keepClosed: true, ...(speaker ? { speaker } : {}) })
        .catch((error) => console.warn(`[card-check] ${botId}: ${error instanceof Error ? error.message : String(error)}`));
      return true;
    },
  });
  return openCardsRecheck;
}

export function buildRoutineCheckFollowUps({
  RoutineCheckFollowUps, serverApprovalWords, languageOfPerson, effectiveRunAs, lastingProblem, routineFixNeed,
  routineProblemPlace, routineProblemKey, store, cardWithCheckNote,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** #4579: Run a check's answered card says what its run did, once it ends
   * (routines/routine-problem-answer.ts). The line replaces the card's note,
   * and the one after its words for an app that reads only those. */
  const routineCheckFollowUps = new RoutineCheckFollowUps({
    words: (routineId) => {
      const routine = liveDeps.routines?.routineById(routineId);
      return serverApprovalWords(languageOfPerson(routine ? effectiveRunAs(routine) : undefined));
    },
    stillWrong: (routineId) => {
      const routine = liveDeps.routines?.routineById(routineId);
      return Boolean(routine && lastingProblem(routineFixNeed(routine)));
    },
    checkCards: (routineId) => {
      const routine = liveDeps.routines?.routineById(routineId);
      const place = routine ? routineProblemPlace(routine, false) : null;
      if (!place) return [];
      const key = routineProblemKey(routineId);
      return store.checkRunCardsFor(place.threadId)
        .filter((row) => row.card?.askKey === key)
        .map((row) => ({ routineId, threadId: place.threadId, messageId: row.id, runId: row.card!.checkRunId! }));
    },
    tell: (card, note) => {
      const row = store.messagesFor(card.threadId).find((message) => message.id === card.messageId);
      if (!row?.card) return;
      store.patchMessage(card.threadId, row.id, { card: cardWithCheckNote(row.card, note) });
    },
  });
  return routineCheckFollowUps;
}

export function buildRoutineProblemCards({
  RoutineProblemCards, investigationNeed, investigationRuns, store, effectiveRunAs, serverApprovalWords,
  languageOfPerson, botmailConfined, investigationPrompt, investigationTurns, recordInvestigationRecovery,
  startTurn, routineRunSpeaker, clipReadable, redactSecretsInText, routineProblemPlace, createAgentCard,
  roomPeopleOf, notifyRoomAskAddressee, raiseHarnessQuestion, askKeysFor, routineFixCardDetails,
  routineSourceOwner, signalLedger, signalKeys, askKeyIndex, routineProblemCardIn, pendingQuestionNotice,
  tellPerson, routineProblemPerson, routineProblemKey, ROUTINE_PROBLEM_KIND,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const routineProblemCards = new RoutineProblemCards<Routine>({
    need: routine => {
      const need = investigationNeed(investigationRuns(routine));
      return need && !routine.enabled ? { ...need, kind: "paused" } : need;
    },
    investigate: (routine, need, publish, unavailable) => {
      const bot = store.bot(routine.botId);
      const runs = investigationRuns(routine).filter(run => run.finishedAt !== undefined && run.finishedAt >= need.since)
        .sort((a, b) => b.finishedAt! - a.finishedAt! || b.createdAt - a.createdAt).slice(0, 3);
      const latest = runs[0];
      if (!bot || !latest) { unavailable(""); return; }
      const person = effectiveRunAs(routine);
      const words = serverApprovalWords(languageOfPerson(person));
      // #5100: openedBy marks this as a bot's hidden investigation, not a #291
      // AI-client conversation, so its turns are never relayed into the chat.
      const task = store.createTask(bot.id, routine.name, false, undefined,
        { botId: bot.id, name: bot.name, at: Date.now(), ...botmailConfined.setOff({ runs }) }, undefined, person, (0, liveDeps.runTaskModelFor)(bot.id, latest), true);
      if (!task) { unavailable(""); return; }
      const threadId = task.threadId;
      const prompt = investigationPrompt(routine, runs, words.locale, words.t("routine.problemCard.pause"),
        { selection: bot.computer ?? "auto", hosts: bot.remoteHosts }, run =>
          run.threadId && !store.isConfidentialThread(run.threadId) && store.taskByThread(bot.id, run.threadId)?.routineRunId === run.id
            ? store.messagesFor(run.threadId) : []);
      investigationTurns.start(threadId, { ...latest, access: routine.access, actAs: routine.actAs }, prompt, {
        ask: publish, unavailable,
        readRun: id => investigationRuns(routine).find(run => run.id === id),
        messages: () => store.messagesFor(threadId),
        stillBroken: () => {
          const current = liveDeps.routines?.routineById(routine.id);
          return current?.botId === bot.id && effectiveRunAs(current) === person && investigationNeed(investigationRuns(current))?.since === need.since;
        },
        recovered: check => recordInvestigationRecovery(latest.id, check),
        dispatch: (text, onTurnSettled, onDispatchError) => startTurn(bot.id, text, {
          threadId, runOn: routine.runOn, speaker: routineRunSpeaker(routine), unattended: true,
          automationSource: "schedule", cardContinuation: true, onTurnSettled, onDispatchError,
        }),
      });
    },
    facts: (routine, need) => {
      const run = need.runId ? liveDeps.routines?.runsOfRoutineAsStored(routine.id).find((entry) => entry.id === need.runId) : undefined;
      const summary = run?.error || run?.problems || need.text;
      const readiness = run?.readiness?.find((check) => !check.ok)?.line;
      return {
        summary: clipReadable(redactSecretsInText(summary), 500),
        ...(readiness ? { readiness: redactSecretsInText(readiness) } : {}),
        count: need.failures ?? run?.problemRepeat?.count ?? 1,
      };
    },
    words: (routine) => serverApprovalWords(languageOfPerson(effectiveRunAs(routine))),
    ask: (routine, input, options) => {
      const place = routineProblemPlace(routine, !("retire" in input));
      if (!place) return;
      const { bot, threadId, group } = place;
      const posted = botmailConfined.shownFor(investigationRuns(routine).findLast(botmailConfined.ran) ?? null, () => createAgentCard({
        store,
        bot,
        threadId,
        input: input as unknown as Record<string, unknown>,
        ...(group ? { room: { people: roomPeopleOf(group), name: group.name, fromRun: true }, notifyAddressee: notifyRoomAskAddressee } : {}),
        personLanguage: languageOfPerson(effectiveRunAs(routine)),
        raiseQuestion: (choice: HarnessChoice) => raiseHarnessQuestion(threadId, { ...choice, ...(group ? { askerBotId: bot.id } : {}), ...(options?.quiet ? { quiet: true as const } : {}) }),
        askKeys: askKeysFor(bot, threadId, threadId),
      }));
      if (!posted.ok) console.warn(`routine ${routine.id} fix card: ${posted.error}`);
      // #4438: the raw words its plain sentence replaced, under Details
      else if ("question" in input) routineFixCardDetails(routine, input.key, input.technical);
      return posted.ok ? posted.messageId : undefined;
    },
    // #4316: the run's routine-failed notification (onRunFailed, told once per
    // run and status) already told this failure
    runFailureTold: (routine, need) => {
      const run = need.runId ? liveDeps.routines?.runsOfRoutineAsStored(routine.id).find((entry) => entry.id === need.runId) : undefined;
      if (!run || (run.status !== "failed" && run.status !== "blocked")) return false;
      const bot = store.bot(run.botId);
      const told = (routineSourceOwner(run)?.bot ?? bot)?.id;
      return Boolean(told && signalLedger.find(told, signalKeys.runProblem(run.id, run.status)));
    },
    pending: (routine, key) => askKeyIndex.find(key, routineProblemCardIn(routineProblemPlace(routine, false))),
    latest: (routine, key) => {
      const place = routineProblemPlace(routine, false);
      const rows = place ? store.messagesFor(place.threadId) : [];
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const row = rows[index]!;
        if (row.kind === "options" && row.card?.askKey === key) return { at: row.at };
      }
      return null;
    },
    remind: (routine, found, step) => {
      const note = pendingQuestionNotice(found.threadId, found.message.id);
      const row = store.messagesFor(found.threadId).find((message) => message.id === found.message.id);
      if (row?.card) store.patchMessage(found.threadId, row.id, { card: { ...row.card, remindedAt: Date.now() } });
      // #4250 (S3): a day, then weekly; each step rings once (the ledger's step)
      if (note) tellPerson(routineProblemPerson(routine), { key: routineProblemKey(routine.id), kind: ROUTINE_PROBLEM_KIND, bot: routine.botId, step, notification: { notification: note } });
    },
    now: () => Date.now(),
    // #4250: the told state and the reminder step, in the person's signal ledger
    signals: signalLedger,
    person: (routine) => routineProblemPerson(routine),
  });
  return routineProblemCards;
}

export function buildRoutineCheapPathCards({
  RoutineCheapPathCards, firstToolStep, store, serverApprovalWords, languageOfPerson, effectiveRunAs, IDENTITY,
  routineProblemPlace, botmailConfined, investigationRuns, createAgentCard, roomPeopleOf, notifyRoomAskAddressee,
  raiseHarnessQuestion, askKeysFor, askKeyIndex, routineProblemCardIn, signalLedger, routineProblemPerson,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** #4250 (S6): a routine that keeps ending quiet after the same read is
   * offered, once, to make that read its pre-check or its product trigger
   * (routines/routine-cheap-path.ts), on a quiet keyed card in the place its
   * fix card would go. */
  const routineCheapPathCards = new RoutineCheapPathCards<Routine>({
    runs: (routine) => liveDeps.routines?.runsOfRoutineAsStored(routine.id) ?? [],
    firstStep: (run) => (run.threadId ? firstToolStep(run, store.messagesFor(run.threadId)) : null),
    words: (routine) => serverApprovalWords(languageOfPerson(effectiveRunAs(routine))),
    productTrigger: () => IDENTITY.kind === "perspicax",
    ask: (routine, input) => {
      const place = routineProblemPlace(routine, !("retire" in input));
      if (!place) return false;
      const { bot, threadId, group } = place;
      const posted = botmailConfined.shownFor(investigationRuns(routine).findLast(botmailConfined.ran) ?? null, () => createAgentCard({
        store,
        bot,
        threadId,
        input: input as unknown as Record<string, unknown>,
        ...(group ? { room: { people: roomPeopleOf(group), name: group.name, fromRun: true }, notifyAddressee: notifyRoomAskAddressee } : {}),
        personLanguage: languageOfPerson(effectiveRunAs(routine)),
        // a saving to take or leave: shown and waiting, never rung
        raiseQuestion: (choice: HarnessChoice) => raiseHarnessQuestion(threadId, { ...choice, ...(group ? { askerBotId: bot.id } : {}), quiet: true as const }),
        askKeys: askKeysFor(bot, threadId, threadId),
      }));
      if (!posted.ok) console.warn(`routine ${routine.id} cheap path card: ${posted.error}`);
      return posted.ok;
    },
    pending: (routine, key) => Boolean(askKeyIndex.find(key, routineProblemCardIn(routineProblemPlace(routine, false)))),
    now: () => Date.now(),
    signals: signalLedger,
    person: (routine) => routineProblemPerson(routine),
  });
  return routineCheapPathCards;
}

export function buildSideJobs({
  createSideJobs, store, registry, policyModelRefusal, cacheUntilConfigChanges, helperSelection, hostedModels,
  summaryTasks, assertWithinBudget, cfg, DATA_DIR, bookTurnUsage, botOneShotText, summaryModelFor,
}: Record<string, any>) {
  // job yet, so that resolver job is unused here.
  const sideJobs = createSideJobs({
    bot: (botId) => store.bot(botId),
    instance: (instanceId) => registry.get(instanceId),
    refusal: (instance) => policyModelRefusal(instance),
    // read from the file as it is now, like the sign-in list: a helper removed from config.json stops being used at once
    helper: cacheUntilConfigChanges((config) => helperSelection(config)),
    ...(hostedModels ? { modelAllowed: (selection: ModelSelection) => hostedModels.allows(selection) } : {}),
    summaryRefusal: (choice, bot) => summaryTasks.writerRefusal(choice, bot),
    assertWithinBudget: () => assertWithinBudget(cfg, DATA_DIR),
    book: bookTurnUsage,
    log: (line) => console.log(line),
    signIn: (botId, instance, call) => {
      const bot = store.bot(botId);
      const engine = registry.get(instance.instanceId);
      return bot && engine ? botOneShotText(bot, engine, call) : call;
    },
    summaryModel: (bot) => summaryModelFor(bot),
  });
  return sideJobs;
}

export function buildSignInCards({ createSignInCards, accessCardMessages, store, registry, signalGate, engineLogins, turnSlotFor, signedOutHeld }: Record<string, any>, liveDeps: Record<string, any>) {
  // account signs in again (server/engines/sign-in-cards.ts).
  const signInCards = createSignInCards({
    accessCards: () => accessCardMessages(),
    messagesFor: (threadId) => store.messagesFor(threadId),
    mainThreadOf: (botId) => store.bot(botId)?.threadId ?? null,
    accountOf: (botId) => {
      const bot = store.bot(botId);
      const instance = bot ? registry.get(bot.modelSelection.instanceId) : null;
      return instance ? { instanceId: instance.instanceId, driverKind: instance.driverKind } : null;
    },
    remove: (threadId, messageId) => store.removeMessage(threadId, messageId),
    withdrawNotice: ({ threadId, botId, at, personIds }) => {
      for (const person of personIds) {
        signalGate.withdraw(person, (held) => held.threadId === threadId && (!held.botId || held.botId === botId) && held.at >= at - 1_000 && held.at <= at + 60_000);
      }
    },
    signInWorks: (payer, botId, account) => {
      if (!engineLogins) return true;
      const bot = store.bot(botId);
      const slot = bot ? turnSlotFor(bot, account) : "primary";
      if (engineLogins.expired(payer, account.driverKind, slot, account.instanceId)) return false;
      return !signedOutHeld(account.instanceId, (0, liveDeps.refusalAccount)("subscription", payer, slot), Date.now());
    },
    log: (line) => console.info(line),
  });
  return signInCards;
}

export function buildEngineFallbackCards({
  createEngineFallbackCards, signInCards, store, ENGINE_FALLBACK_KIND, tellPerson, signalKeys,
  deliverableNotification,
}: Record<string, any>) {
  const engineFallbackCards = createEngineFallbackCards({
    pendingKeyed: (key, person) => signInCards.pendingKeyed(key, person),
    append: (threadId, access, text) => {
      const bot = store.bot(access.botId);
      store.appendMessage(threadId, { role: "bot", kind: "access", ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}), access, text: text.slice(0, 500) });
    },
    notify: (access, threadId, text, title, routineRunId) => {
      const bot = store.bot(access.botId);
      if (!bot) return;
      // #4250: one ring per person and engine for the spell, a restart
      // included; a server engine's card rings in each administrators' home
      const payer = access.payerPrincipalId?.trim();
      const key = access.key ?? `${ENGINE_FALLBACK_KIND}:${access.botId}`;
      tellPerson(payer || "server", {
        key: payer ? key : signalKeys.inHome(key, threadId), kind: ENGINE_FALLBACK_KIND, bot: access.botId, label: title,
        notification: { notification: deliverableNotification("routine-deferred", bot, threadId, text, { title }), access, ...(routineRunId ? { routineRunId } : {}) },
      });
    },
  });
  return engineFallbackCards;
}

export function buildOneShotSignIn({
  createOneShotSignIn, botOneShotAccess, readinessFailureClass, subscriptionExpiredCard, turnSlotFor,
  signInCards, signedOutHeld, engineLogins, redactSecretsInText,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const oneShotSignIn = createOneShotSignIn<BotRecord, ProviderInstance>({
    account: (bot, instance) => botOneShotAccess(bot, instance),
    verdict: (message) => readinessFailureClass(message),
    signInRefusal: (bot, instance, ranOn, message) => subscriptionExpiredCard(bot, instance, ranOn, message),
    renew: (bot, instance, payerPrincipalId) => liveDeps.signInRecheck
      ? liveDeps.signInRecheck.refused(payerPrincipalId, instance.driverKind, turnSlotFor(bot, instance), instance.instanceId)
      : Promise.resolve(false),
    signedIn: (_bot, instance, ranOn) => {
      if (ranOn?.payerPrincipalId) signInCards.signedIn(ranOn.payerPrincipalId, { instanceId: instance.instanceId });
    },
    stillRefused: (bot, instance, ranOn) => {
      const slot = turnSlotFor(bot, instance);
      const payer = ranOn?.payerPrincipalId?.trim();
      if (!payer) return signedOutHeld(instance.instanceId, (0, liveDeps.refusalAccount)("server", undefined, slot), Date.now());
      const account = (0, liveDeps.refusalAccount)(ranOn?.via ?? "subscription", payer, slot);
      if (signedOutHeld(instance.instanceId, account, Date.now())) return true;
      return Boolean(engineLogins?.expired(payer, instance.driverKind, slot, instance.instanceId));
    },
    log: (line) => console.info(line),
    redact: (text) => redactSecretsInText(text),
  });
  return oneShotSignIn;
}

export function buildSoulSorter({
  createSoulSorter, botTextEngine, store, soulSortWriters, RULE_MAX_CHARS, recordProfileChange, broadcast,
  wireBot,
}: Record<string, any>) {
  // classification keeps the text in the soul and says so.
  const soulSorter = createSoulSorter({
    classifier: (botId) => {
      const engine = botTextEngine(botId, "soul-sort");
      if (!engine) return null;
      // botTextEngine already named it: the fast model on the bot's engine, else its own.
      return (prompt, signal) => engine.generateText(prompt, { noThinking: true, signal, maxTokens: 2_000 });
    },
    botName: (botId) => store.bot(botId)?.name ?? "",
    writers: soulSortWriters({ memoryOn: (botId) => store.bot(botId)?.memoryEnabled !== false }),
    ruleMax: RULE_MAX_CHARS,
    currentSoul: (botId) => {
      const bot = store.bot(botId);
      return bot ? bot.soul ?? "" : null;
    },
    commitSoul: (botId, soul, expected) => {
      const bot = store.bot(botId);
      if (!bot || (bot.soul ?? "") !== expected) return false;
      return Boolean(store.patchBotProfile(botId, { soul }, { soulWrite: "sorted" }));
    },
    sortedAfter: (botId, _report, before, after, actor) => {
      const bot = store.bot(botId);
      if (!bot) return;
      if (before !== after) recordProfileChange(botId, actor === "bot" ? "bot" : "system", "soul-sort", { soul: before }, { soul: after });
      broadcast({ kind: "bot", bot: wireBot(bot) });
    },
  });
  return soulSorter;
}

export function buildSkillReview({
  createSkillReview, skillReviewRuns, cfg, store, skillReviewSteps, botTextEngine, workspaceMaintenance,
  botHasActiveTurn, connectorThread, selfApplyBlocked, listSkills, readSkillFile, appliesDirectly,
  stageSkillWrite, learnSource, reviewedSkillNeedsCard, learnedSkillRuleCandidate, keptCardRule,
  applySkillWriteWithReceipt, appendSkillRequestCard, appendDecision, DATA_DIR, rejectStagedSkillWrite,
  applyOwnStagedSkill, join,
  roomFeedsBot,
}: Record<string, any>) {
  // unattended run), and a conversation that is the bot's own.
  const skillReview = createSkillReview({
    // D-20261210-017: Settings' switch (features.skillReview, off by default), then the bot's own (#2610).
    enabled: (botId) => skillReviewRuns(cfg, store.bot(botId)),
    threshold: () => skillReviewSteps(cfg),
    bot: (botId) => store.bot(botId) ?? undefined,
    engine: (botId) => botTextEngine(botId, "skill-review"),
    busy: (botId) => workspaceMaintenance.active || botHasActiveTurn(botId),
    transcript: (botId, threadId) => {
      const owned = connectorThread(botId, threadId);
      if (!owned || selfApplyBlocked(threadId) || store.isConfidentialThread(threadId)) return null;
      return { messages: store.activePath(threadId), room: Boolean(owned.group), narrowerRoom: Boolean(owned.group && !roomFeedsBot(owned.group, owned.bot)) };
    },
    skills: (botId) => listSkills(botId).map((skill) => ({
      name: skill.name,
      description: skill.description,
      editable: skill.editable,
      enabled: skill.enabled,
      sha256: skill.sha256,
      ...(skill.editable ? { body: readSkillFile(botId, skill.name) } : {}),
    })),
    currentSha: (botId, name) => listSkills(botId).find((skill) => skill.name === name)?.sha256 ?? null,
    apply: (botId, threadId, change) => {
      const bot = store.bot(botId);
      if (!bot) return { ok: false, error: "unknown bot" };
      // A bot's own skill applies with a receipt and Undo; a change that would
      // need a person's review is not raised from the background.
      const direct = appliesDirectly(botId, threadId, botId);
      if (!direct) return { ok: false, error: "this conversation cannot apply skill changes without review" };
      const staged = stageSkillWrite(botId, {
        action: change.action,
        targetName: change.action === "update" ? change.name : undefined,
        files: [{ path: "SKILL.md", content: change.skillMd }],
        gist: change.gist || undefined,
        source: learnSource("automatic review of this conversation"),
      });
      if ("error" in staged) return { ok: false, error: staged.error };
      // A new skill drawn from a finished task is a proposal (#2610): the
      // person keeps it in one click on the card, or turns it down. A fix to
      // a skill in use applies at once, with its receipt, Undo and history.
      // Under Full access the new skill applies too, with its receipt and Undo
      // (2026-11-08: no card at Full for the bot's own work).
      if (reviewedSkillNeedsCard(change.action, direct)) {
        // #2641 (2026-11-08, every card offers Always allow): the card's Always
        // allow keeps the skills this bot learns from its conversations, and a
        // kept rule applies the next one at once, with its receipt and Undo.
        const reviewRule = learnedSkillRuleCandidate();
        const kept = keptCardRule(bot, threadId, reviewRule, ["always-grant"]);
        if (kept) {
          const applied = applySkillWriteWithReceipt(botId, staged, () => {
            const receipt = appendSkillRequestCard({ botId, threadId, staged, applied: true });
            appendDecision(DATA_DIR, { threadId, requestId: receipt.requestId, botId, botName: bot.name,
              tool: "stage_skill", summary: receipt.summary, decision: "auto-approved", source: "owner-rule", rule: kept.id });
          });
          if ("error" in applied) {
            rejectStagedSkillWrite(botId, staged.id);
            return { ok: false, error: applied.error };
          }
          return { ok: true };
        }
        appendSkillRequestCard({ botId, threadId, staged, ownerRule: reviewRule });
        return { ok: true };
      }
      const applied = applyOwnStagedSkill(bot, threadId, staged, direct);
      return "error" in applied ? { ok: false, error: applied.error } : { ok: true };
    },
    statePath: join(DATA_DIR, "skill-review.json"),
    log: (line) => console.log(line),
  });
  return skillReview;
}

export function buildMemoryWatch({ MemoryWatch, idleEngines, memoryGuard, runningTurnEngines }: Record<string, any>) {
  const memoryWatch = new MemoryWatch({
    pool: idleEngines,
    intervalMs: memoryGuard.intervalMs,
    highRatio: memoryGuard.highRatio,
    criticalRatio: memoryGuard.criticalRatio,
    childOomScoreAdj: memoryGuard.childOomScoreAdj,
    liveEngines: () => runningTurnEngines.size
  });
  return memoryWatch;
}

export function buildLocalVmAuto({
  DESKTOP_MANAGED, IDENTITY, LocalVmAutoStarter, localVmMode, cfg, managedPolicy, hostComputerRefusal,
  containerComputerStatus, SHARED_LOCAL_VM_TARGET, startContainerRuntime, containerComputerAction,
  localVmResources, localVmAutoLifecycle, localVmLifecycleBusy, LOCAL_VM_DESKTOP_WAIT_MS,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The desktop app's own server keeps its Local VM up by itself
   * (server/computer/local-vm-auto.ts): at launch, when a bot needs it, and after a
   * failure with a growing delay. Never on an organization server (the Local
   * VM there lives on each person's computer, electron/local-vm.mjs), a
   * Cloud home, or a self-hosted server without the desktop app. */
  const localVmAuto = DESKTOP_MANAGED && IDENTITY.kind !== "perspicax" && !process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE
    ? new LocalVmAutoStarter({
      mode: () => localVmMode(cfg),
      allowed: () => managedPolicy.computerAllowed("localVm") && !hostComputerRefusal(),
      status: () => containerComputerStatus(undefined, undefined, SHARED_LOCAL_VM_TARGET),
      startRuntime: (status) => startContainerRuntime(status.runtime),
      prepareImage: async () => {
        if (liveDeps.localVmImageBusy || liveDeps.localVmModeChangeBusy) throw new Error("another Local VM setup action is still running");
        liveDeps.localVmImageBusy = true;
        try { return await containerComputerAction("pull", undefined, undefined, SHARED_LOCAL_VM_TARGET, localVmResources(cfg)); } finally { liveDeps.localVmImageBusy = false; }
      },
      create: () => localVmAutoLifecycle("run"),
      start: () => localVmAutoLifecycle("start"),
      remove: () => localVmAutoLifecycle("remove"),
      busy: () => liveDeps.localVmImageBusy || liveDeps.localVmModeChangeBusy || localVmLifecycleBusy.has(SHARED_LOCAL_VM_TARGET.key),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      schedule: (run, ms) => { const timer = setTimeout(run, ms); timer.unref?.(); return timer; },
      cancel: (handle) => clearTimeout(handle as NodeJS.Timeout),
      desktopWaitMs: LOCAL_VM_DESKTOP_WAIT_MS
    })
    : null;
  return localVmAuto;
}
