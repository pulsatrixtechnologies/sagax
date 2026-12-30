// @ts-nocheck

export function buildAccountSwitch({
  createAccountSwitch, accountMeter, usageForecast, accountSwitchSettingOf, personAccountSwitchDefaults,
  registry, engineDisplayName, providerOfInstance, accountSwitchPerson, IDENTITY, accountOwnedBy, accountOwnerOf,
  cfg, personalProviderInstances, engineNameForPerson, accountWords, driverDisplayName, limitFailoverStore,
  activeEngineRefusal, DATA_DIR, personLearnedRouting,
}: Record<string, any>) {
  const accountSwitch = createAccountSwitch({
    now: () => Date.now(),
    meter: accountMeter,
    forecast: usageForecast,
    setting: (person, provider) => accountSwitchSettingOf(personAccountSwitchDefaults(person)[provider]),
    provider: (instanceId) => {
      const live = registry.get(instanceId);
      const facts = live ? { instanceId, driverKind: live.driverKind, displayName: engineDisplayName(live) } : null;
      return (facts && providerOfInstance(facts)?.id) || live?.driverKind || instanceId;
    },
    person: accountSwitchPerson,
    // M-20261119-015 isolation: the organization's accounts and the person's own, never another person's
    open: (person, instanceId) => IDENTITY.kind !== "perspicax" ||
      accountOwnedBy(accountOwnerOf(cfg.instances, instanceId) ?? personalProviderInstances.ownerOf(instanceId), person),
    label: (person, instanceId, index, total) => {
      const live = registry.get(instanceId);
      const driver = live?.driverKind ?? "";
      const named = engineNameForPerson(instanceId, live ? engineDisplayName(live) : instanceId, driver, IDENTITY.kind === "perspicax" ? person : null);
      return accountWords({ displayName: named }, driverDisplayName(driver)) ?? (total > 1 ? `Account ${index + 1}` : named);
    },
    held: (payer, instanceId) => {
      if (limitFailoverStore.blockedUntil(payer, instanceId) !== null) return true;
      const refusal = activeEngineRefusal(instanceId, undefined, Date.now());
      return refusal?.cause === "usage_limit" || refusal?.cause === "credits";
    },
    learnedDataDir: DATA_DIR,
    learnedRouting: (person) => personLearnedRouting(person),
  });
  return accountSwitch;
}

export function buildLimitFailover({
  createLimitFailoverHost, limitFailoverStore, registry, engineDisplayName, engineProbesNeedRead, IDENTITY,
  probeEngines, reportBackgroundError, limitCandidatesNow, personOwnAccount, rememberAutoRefusal, planLimitUntil,
  planUsedPercentOf, planWorked, store, accountSwitch, learnedAccountInput, noteAccountPick, cfg,
  botRecoveryBackups, limitFailoverConfig, autoPayerKey, routineEngineForBot, routineEngineRefusal,
  ownerPaysForMember, threadBusy, broadcast, wireBot, isInternalTurn, computerSelectionTurns,
  directRequestOwners, notify, withBotNotify, deliverableNotification, limitLineWords, policyModelRefusal,
  orgEngineAllowRefusal, effectiveBotOwner, orgEngineHiddenRefusal, checkedTaskModelSwitch, hostedModels,
  limitFailoverRow, writeLimitLine, raiseEngineFallback, autoTurnsByThread, createLimitFailoverResend,
  getLeafHost, coordinationAccountRetries, botmailConfined, listedRun, routineRerunStartedBy,
  continueAutomationIn,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The engines a turn of this speaker may run on, from what is known now
   * (the probe cache on a solo server is not read again). */
  const limitFailover = createLimitFailoverHost({
    store: limitFailoverStore,
    now: () => Date.now(),
    enabled: () => process.env.SAGAX_LIMIT_FAILOVER?.trim() !== "0",
    engineName: (instanceId) => {
      const live = registry.get(instanceId);
      return live ? engineDisplayName(live) : instanceId;
    },
    engine: (instanceId) => {
      const live = registry.get(instanceId);
      return live ? { instanceId, driverKind: live.driverKind } : undefined;
    },
    candidates: async (botId, threadId, speaker) => {
      // No speaker known is an unknown person, never the owner (resolveTurnSpeaker).
      // Solo: which engines are signed in comes from the probe cache; read it
      // now when it is empty or stale, a backup is chosen only from what is known.
      if (engineProbesNeedRead(IDENTITY.kind, liveDeps.engineProbes, liveDeps.ENGINE_PROBE_TTL_MS)) {
        await probeEngines().catch(reportBackgroundError);
      }
      return limitCandidatesNow(botId, threadId, speaker);
    },
    personalAccount: (candidate) => registry.get(candidate.instanceId)?.localModel !== true &&
      (IDENTITY.kind === "perspicax" ? personOwnAccount(candidate) : candidate.via === "server"),
    candidatesNow: limitCandidatesNow,
    // A wake's or a call's fast model the limit refused is skipped by the
    // next fast pick for this payer (voicePickForTurn reads autoRefusalsFor).
    refuseModel: (payer, selection, until) => rememberAutoRefusal(payer, { instanceId: selection.instanceId, model: selection.model }, until),
    // A plan window the person's usage report showed spent (J4), until a turn
    // on that engine works for them again: Sagax's own picks (quick, a mode, Auto) skip it.
    planLimitUntil: (payer, instanceId) => planLimitUntil(payer, instanceId),
    // #2192: used percent for silent same-provider rotation before the limit.
    planUsedPercent: (payer, instanceId) => planUsedPercentOf(payer, instanceId),
    // #0867: the instances folded on the same login share the plan, so all of them are cleared.
    planWorked: (payer, instanceId) => planWorked(payer, instanceId),
    // #5014: the person's account strategy among the accounts of one provider
    accountChoice: ({ botId, threadId, payer, driverKind, current, pool }) => {
      const task = store.taskByThread(botId, threadId);
      // no engine session open on its account: a new conversation, no cache to keep
      const fresh = !task?.resumeCursors || task.resumeCursors[current] === undefined;
      const model = task?.modelSelection?.model ?? store.projectBotForTask(botId, threadId)?.modelSelection?.model;
      return accountSwitch.choose({ payer, threadId, driverKind, current, pool, fresh, ...learnedAccountInput(threadId, model) });
    },
    accountRank: (payer, driverKind, pool) => accountSwitch.rank(payer, driverKind, pool),
    noteAccountPick: (botId, threadId, pick, moved) => noteAccountPick(botId, threadId, pick, moved),
    preferred: (botId, threadId) => {
      const bot = threadId ? store.projectBotForTask(botId, threadId) : store.bot(botId);
      const orgDefault = cfg.newBotDefaults?.profile.modelSelection ?? cfg.defaultModelSelection;
      return [...botRecoveryBackups(bot, cfg), ...(orgDefault ? [{ instanceId: orgDefault.instanceId, model: orgDefault.model }] : [])];
    },
    config: (instanceId) => limitFailoverConfig(instanceId),
    payer: (botId, speaker) => {
      const bot = store.bot(botId);
      return bot ? autoPayerKey(bot, (speaker ?? { origin: "person" }) as TurnSpeaker) : "server";
    },
    refusal: (botId, threadId, speaker, instanceId) => {
      const bot = threadId ? store.projectBotForTask(botId, threadId) : store.bot(botId);
      const engine = bot && routineEngineForBot(bot, (speaker ?? { origin: "person" }) as TurnSpeaker, instanceId);
      return engine ? routineEngineRefusal(engine, Date.now()) : undefined;
    },
    ownerPays: (botId, speaker) => {
      const bot = store.bot(botId);
      return bot ? ownerPaysForMember(bot, (speaker ?? { origin: "person" }) as TurnSpeaker) : false;
    },
    threadSelection: (botId, threadId) => store.projectBotForTask(botId, threadId)?.modelSelection ?? null,
    busy: threadBusy,
    accountRetryFinished: (botId) => {
      const bot = store.bot(botId);
      if (bot) broadcast({ kind: "bot", bot: wireBot(bot) });
    },
    prepareReconnectNotice: (threadId, line) => {
      const bot = store.botByThread(threadId);
      if (!bot || isInternalTurn(threadId) || computerSelectionTurns.get(threadId)?.selected) return;
      const request = directRequestOwners.get(threadId);
      const personTurn = request?.origin?.kind === "user" && request.personLine === true;
      const alerts = liveDeps.fyiReplyThreads.has(threadId) ? "fyi" : !liveDeps.silentReplyThreads.has(threadId);
      return () => notify(withBotNotify(deliverableNotification("done", bot, threadId, limitLineWords(threadId, line), {
        avatarUrl: bot.avatarUrl, ...(personTurn ? { personTurn: true } : {}),
      }), alerts));
    },
    switchThread: (botId, threadId, to, back) => {
      const current = store.projectBotForTask(botId, threadId);
      if (!current) return "the conversation is gone";
      if (threadBusy(botId, threadId)) return "the conversation is working";
      const target = registry.get(to.instanceId);
      if (!target?.enabled) return "the engine is unavailable";
      // D-20261126-018: going back to the engine it left, or to its bot's own,
      // is no new choice of a hidden provider
      const alreadyOn = back === true || to.instanceId === current.modelSelection.instanceId || to.instanceId === store.bot(botId)?.modelSelection.instanceId;
      const refusal = policyModelRefusal(target) ?? orgEngineAllowRefusal(to.instanceId, effectiveBotOwner(current))
        ?? (alreadyOn ? undefined : orgEngineHiddenRefusal(to.instanceId));
      if (refusal) return refusal;
      const checked = checkedTaskModelSwitch(current, to, false, true, { returning: back === true });
      if (!checked.ok) return checked.error;
      if (!store.switchTaskModel(botId, threadId, checked.selection, false, {
        ...hostedModels?.resetTask(current.modelSelection, checked.selection), rewound: true
      })) return "the model switch could not be saved";
      return null;
    },
    note: (threadId, line) => {
      store.appendMessage(threadId, { role: "bot", kind: "activity", tool: limitFailoverRow(threadId, line) });
    },
    replaceFailure: (threadId, turnId, line, since) => writeLimitLine(store, threadId, turnId, line, since, {
      row: (written) => limitFailoverRow(threadId, written),
      request: directRequestOwners.get(threadId),
    }),
    // #4233: out of credit with a backup in its place: one fix card per person and engine
    onCreditFallback: (dispatch, threadId, backup) => {
      const bot = store.bot(dispatch.botId);
      const engine = bot ? routineEngineForBot(bot, dispatch.speaker as TurnSpeaker, dispatch.engine.instanceId) : undefined;
      const to = registry.get(backup.instanceId);
      if (bot && engine) raiseEngineFallback(bot, threadId, engine, to ? engineDisplayName(to) : backup.instanceId, "credits");
    },
    request: (threadId) => directRequestOwners.get(threadId),
    autoRefuse: (threadId, payer, until) => {
      const ran = autoTurnsByThread.get(threadId)?.entry;
      if (ran) rememberAutoRefusal(payer, ran, until);
    },
    resend: createLimitFailoverResend(getLeafHost, coordinationAccountRetries), setOffByRun: (runId) => botmailConfined.setOff({ runs: [listedRun(liveDeps.routines, runId)] }),
    rerunRoutine: (routineId, fromRunId, setOff) => {
      const routine = liveDeps.routines?.getRoutine(routineId);
      if (!routine?.enabled || !liveDeps.routines) return false;
      // Clear a waiting / queued run parked on reconnect or usage wait so the
      // backup run is not stuck behind it.
      const prior = fromRunId ? listedRun(liveDeps.routines, fromRunId) : undefined;
      if (prior && ["queued", "waiting"].includes(prior.status)) {
        void liveDeps.routines.cancelRun(prior.id, "Continued on a backup engine after a usage limit").catch(reportBackgroundError);
      }
      // #2939: the rerun of a person's run is still theirs, so the memory's
      // duplicate check (automatic runs only) never takes it for a copy of
      // the run that just hit the limit.
      return Boolean(liveDeps.routines.runNow(routineId, undefined, routineRerunStartedBy(prior), undefined, prior ? botmailConfined.setOff({ runs: [prior] }) : setOff));
    },
    clearRoutineRun: (runId) => {
      const prior = listedRun(liveDeps.routines, runId);
      if (prior && ["queued", "waiting"].includes(prior.status)) {
        void liveDeps.routines!.cancelRun(prior.id, "Waiting for the engine's usage limit to reset").catch(reportBackgroundError);
      }
    },
    // #3552: one way to resume a conversation whose message is held.
    messageHeld: (botId, threadId) => {
      const continued = liveDeps.routines ? continueAutomationIn(liveDeps.routines.listRoutines(), botId, threadId) : undefined;
      if (continued) liveDeps.routines!.remove(continued.id);
    },
  });
  return limitFailover;
}

export function buildCacheKeepWarm({
  createCacheKeepWarm, store, cacheKeepWarmSettings, cfg, registry, policyModelRefusal, keepWarmBusy, threadBusy,
  spendState, DATA_DIR, bookTurnUsage, broadcast, wireBot,
}: Record<string, any>) {
  const cacheKeepWarm = createCacheKeepWarm({
    now: () => Date.now(),
    after: (ms, fn) => {
      const timer = setTimeout(fn, ms);
      timer.unref?.();
      return { cancel: () => clearTimeout(timer) };
    },
    windowMs: (botId) => {
      const bot = store.bot(botId);
      const workspace = cacheKeepWarmSettings(cfg);
      const on = bot?.cacheKeepWarm ?? workspace.enabled;
      return bot && on ? workspace.windowMinutes * 60_000 : null;
    },
    ineligible: ({ threadId, botId, instanceId }) => {
      if (!store.bot(botId)) return "the bot was deleted";
      if (!store.taskByThread(botId, threadId) && !store.groupByThread(threadId)) return "the thread was deleted";
      const instance = registry.get(instanceId);
      if (!instance?.adapter.cacheKeepWarm) return "this engine cannot keep its cache warm";
      if (policyModelRefusal(instance)) return "this engine is not allowed here";
      // A metered API key's cache lives five minutes: pinging it costs more
      // than the re-write it saves (see server/cache-keepwarm.ts).
      if (registry.lastSnapshot(instanceId)?.billing !== "subscription") return "keep-warm runs only on a Claude subscription sign-in";
      return null;
    },
    busy: (target) => keepWarmBusy(target, { thread: threadBusy, room: (threadId) => Boolean(store.groupByThread(threadId)?.busyBotId) }),
    overBudget: () => spendState(cfg, DATA_DIR)?.exceeded === true,
    ping: async ({ threadId, instanceId }, signal) => {
      const warm = registry.get(instanceId)?.adapter.cacheKeepWarm;
      return warm ? warm.ping(threadId, { signal }) : { ok: false, reason: "this engine cannot keep its cache warm" };
    },
    hold: ({ threadId, instanceId }, until) => { registry.get(instanceId)?.adapter.cacheKeepWarm?.hold(threadId, until); },
    book: ({ threadId, botId, instanceId }, result) => {
      const bot = store.bot(botId);
      const instance = registry.get(instanceId);
      if (!bot || !instance) return;
      // The ledger only (spend and the cap): a ping is not a turn of the thread.
      bookTurnUsage({
        botId: bot.id,
        botName: bot.name,
        threadId,
        instanceId,
        driverKind: instance.driverKind,
        model: result.model ?? store.taskByThread(bot.id, threadId)?.modelSelection?.model ?? bot.modelSelection.model,
        input: result.input + result.cacheRead + result.cacheWrite,
        output: result.output,
        cachedInput: result.cacheRead,
        costUsd: result.costUsd,
        trigger: { kind: "bot", botId: bot.id }
      });
    },
    changed: ({ threadId }) => {
      const bot = store.botByThread(threadId);
      if (bot) broadcast({ kind: "bot", bot: wireBot(bot) });
    }
  });
  return cacheKeepWarm;
}

export function buildLimitReset({
  createLimitResetHost, createPlanReportWatch, spentPlans, notePlanLimits, IDENTITY, planAccountsFromInstances,
  providerConfigs, limitPlanDriver, engineLogins, isPrincipalId, orgPlanAccounts, registry, LIMIT_DRIVER,
  engineLabel, store, limitScopeFor, effectiveBotOwner, SERVER_LIMIT_SCOPE, limitHoldOptions, DATA_DIR,
  limitFailoverStore, limitFailover,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const limitReset = createLimitResetHost({
    ...createPlanReportWatch({ spentPlans, note: (report, payer) => notePlanLimits(report, payer) }),
    accounts: () => {
      // An organization server's own logins pay nobody's turns (its key runs
      // with an empty home, engine-credentials.ts materializeEngineAccess), so
      // their usage is no one's limit there.
      if (IDENTITY.kind === "perspicax") return [];
      try {
        return planAccountsFromInstances(providerConfigs()).filter(limitPlanDriver);
      } catch {
        return [];
      }
    },
    scopeAccounts: (scope) => {
      const principalId = scope.startsWith("person:") ? scope.slice("person:".length) : "";
      const logins = engineLogins;
      if (IDENTITY.kind !== "perspicax" || !logins || !isPrincipalId(principalId)) return [];
      try {
        // The person's own sign-ins only, under the engine's instance id (the id the chat and the routines name).
        return orgPlanAccounts(providerConfigs(), {
          loginDir: (driver, instanceId) => logins.loginDir(principalId, driver, "primary", instanceId),
          signedIn: (driver, instanceId) => logins.signedIn(principalId, driver, "primary", instanceId),
        }).filter((account) => limitPlanDriver(account) && account.access !== "api-key" && !account.signedOut)
          .map((account) => ({ ...account, id: account.instanceId ?? account.id }));
      } catch {
        return [];
      }
    },
    describe: (engine) => {
      const instance = registry.get(engine);
      const driver = instance ? LIMIT_DRIVER[instance.driverKind] : undefined;
      return instance && driver ? { name: engineLabel(engine, instance), driver } : undefined;
    },
    routineScope: (routine, engine) => {
      const bot = routine.botId ? store.bot(routine.botId) : null;
      return bot ? limitScopeFor(effectiveBotOwner(bot), engine) : SERVER_LIMIT_SCOPE;
    },
    routines: () => {
      try { return liveDeps.routines?.listRoutines() ?? []; }
      catch { return []; }
    },
    retime: (routineId, schedule) => {
      try { liveDeps.routines?.update(routineId, { schedule }); }
      catch (error) {
        console.warn(`limit-reset: could not retime ${routineId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    runs: () => {
      try { return liveDeps.routines?.listRunsRaw() ?? []; }
      catch { return []; }
    },
    ...limitHoldOptions(DATA_DIR, limitFailoverStore, limitFailover),
  });
  return limitReset;
}
