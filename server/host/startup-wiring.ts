// @ts-nocheck
import type { WireAccessCard } from "../../shared/wire.ts";

export function buildRoutineNeedsWatch({ RoutineNeedsWatch, routineOnWire, broadcast }: Record<string, any>, liveDeps: Record<string, any>) {
  /** #4098: each routine's need on the live frames as fresh as the chat. */
  const routineNeedsWatch = new RoutineNeedsWatch({
    routines: () => liveDeps.routines?.listRoutines() ?? [],
    need: (routine) => (0, liveDeps.routineNeedsPersonOf)(routine),
    emit: (routine) => {
      const wire = routineOnWire(routine);
      routineNeedsWatch.noteSent(routine.id, wire.needsPerson);
      broadcast({ kind: "routine", routine: wire });
    },
    later: (pass) => { setTimeout(pass, 250).unref?.(); },
    // #4233: each lasting problem's keyed fix card in step with its need
    each: (all) => {
      liveDeps.routineProblemCards.syncAll(all);
      // #4250 (S6): the cheaper path, proposed once
      liveDeps.routineCheapPathCards.syncAll(all);
    },
  });
  return routineNeedsWatch;
}

export function buildSessions({ SessionRegistry, join, DATA_DIR, IDENTITY, emailSignInAllowList, allowedScopes, hostedWorkspaceConfiguration }: Record<string, any>) {
  const sessions = new SessionRegistry({
    file: join(DATA_DIR, "sessions.json"),
    ...(IDENTITY.kind === "perspicax" ? {} : {
      emailScopesSnapshot: () => {
        const membership = emailSignInAllowList();
        return (email: string) => allowedScopes(email, membership);
      }
    }),
    portalMembership: hostedWorkspaceConfiguration()?.portalMembership === true,
    recheckMs: 1_000,
  });
  return sessions;
}

export function buildUserComputers({ createUserComputerRouter, sharedComputers, sharedComputersEnabled }: Record<string, any>, liveDeps: Record<string, any>) {
  // sandbox plugs in here as a second provider ("user-sandbox").
  const userComputers = createUserComputerRouter([{
    target: "user-desktop",
    list: (person: string) => sharedComputers.list(person),
    owns: (person: string, computerId: string) => sharedComputers.list(person).some((computer) => computer.id === computerId),
    request: (person: string, operation: z.infer<typeof sharedComputerOperation>, active: () => boolean) => sharedComputers.request(operation, person, active)
  }], {
    // Read when a call is refused, after cfg is loaded (#1805).
    sharingOffered: () => sharedComputersEnabled(liveDeps.cfg)
  });
  return userComputers;
}

export function buildLiveActivityHub({ LiveActivityHub, apnsConfig, pushActivities, tokensOfConnectedDevices, IDENTITY, localPrincipalId }: Record<string, any>, liveDeps: Record<string, any>) {
  const liveActivityHub = new LiveActivityHub({
    config: apnsConfig,
    store: pushActivities,
    // a phone with an open stream updates locally; a closed phone still gets a push
    liveDeviceTokens: (person) => tokensOfConnectedDevices(
      liveDeps.sseClients,
      person,
      IDENTITY.kind !== "perspicax" ? localPrincipalId() : undefined,
    ),
  });
  return liveActivityHub;
}

export function buildPushHub({
  PushHub, apnsConfig, apnsRelayConfig, ApnsRelaySender, DEFAULT_APNS_BUNDLE_ID, pushDevices, androidPushDevices,
  fcmConfig, FcmSender, IDENTITY, tokensOfConnectedDevices, localPrincipalId, userPreferenceStore,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const pushHub = new PushHub({
    config: apnsConfig,
    relay: apnsRelayConfig.configured
      ? { sender: new ApnsRelaySender({ url: apnsRelayConfig.url, token: apnsRelayConfig.token }), bundleId: process.env.SAGAX_APNS_BUNDLE_ID?.trim() || DEFAULT_APNS_BUNDLE_ID }
      : undefined,
    store: pushDevices,
    android: {
      store: androidPushDevices,
      sender: fcmConfig.configured ? new FcmSender({ config: fcmConfig.config }) : null,
      ...(fcmConfig.configured ? {} : { reason: fcmConfig.reason })
    },
    // a client of this person is here: presence on an organization server,
    // any live stream on a personal one (its only person is the operator)
    connected: (person) => IDENTITY.kind === "perspicax" ? liveDeps.presence.view(person).state !== "offline" : liveDeps.sseClients.size > 0,
    // a phone whose live stream named its APNs token is already in the app
    activeTokens: (person) => tokensOfConnectedDevices(
      liveDeps.sseClients,
      person,
      IDENTITY.kind !== "perspicax" ? localPrincipalId() : undefined,
    ),
    personSound: (person) => {
      if (IDENTITY.kind !== "perspicax") return true;
      try {
        return userPreferenceStore.get(person).preferences["omb-notification-sounds"] !== "0";
      } catch {
        return true;
      }
    },
    // Settings > Notifications > Notification sound, the person's tone on the phone too
    personSoundChoice: (person) => {
      if (IDENTITY.kind !== "perspicax") return undefined;
      try {
        return userPreferenceStore.get(person).preferences["sagax.notificationSound.v1"];
      } catch {
        return undefined;
      }
    }
  });
  return pushHub;
}

export function buildTellPerson({ createTellPerson, signalLedger, withItemLevel, notifyAccess, notify }: Record<string, any>) {
  /** #4250: a proactive item for the person, as `notify` (or its access
   * variant) takes it. */
  interface ProactiveNotice {
    notification: Parameters<typeof notify>[0];
    access?: WireAccessCard;
    routineRunId?: string;
  }
  /** #4250: the one way a proactive item reaches notify: told once per key and
   * step, in the person's ledger, with one log line. */
  const tellPerson = createTellPerson<ProactiveNotice>({
    ledger: signalLedger,
    notify: ({ notification, access, routineRunId }, item) => {
      // #4250 (S2): the writer's level rides the frame, read by the one attention policy
      const leveled = withItemLevel(notification, item.level);
      if (access) notifyAccess(leveled, access, routineRunId);
      else notify(leveled);
    },
  });
  return tellPerson;
}

export function buildPhoneTools({ createPhoneToolBroker, DATA_DIR, broadcast, PHONE_TOOLS_FRAME, pushHub, pushDevices, appendAdminAction }: Record<string, any>, liveDeps: Record<string, any>) {
  // fetch, a push wakes a closed app; the audit names the decision, never data.
  const phoneTools = createPhoneToolBroker({
    dataDir: DATA_DIR,
    notify: (person) => broadcast({ kind: PHONE_TOOLS_FRAME, audience: person }),
    push: (person, request) => pushHub.submit({
      kind: "approval",
      // a question category: no Allow on the lock screen, the phone answers in the app
      prompt: "question",
      personId: person,
      threadId: request.threadId,
      botId: request.botId,
      requestId: request.id,
      title: request.botName,
      body: "Wants to use a tool on your phone. Open Sagax to answer.",
      // the app's own catalog key (ios/App/Localizable.xcstrings), in the phone's language
      bodyLocKey: "Wants to use a tool on your phone. Open Sagax to answer.",
      at: Date.now()
    }),
    pushable: (person) => pushHub.enabled && pushDevices.list(person).length > 0,
    audit: (row) => appendAdminAction(DATA_DIR, {
      category: "approval",
      action: `phoneTool.${row.outcome}`,
      // a card scan comes from the person's own computer, not a bot
      target: row.botId ? { kind: "bot", id: row.botId, name: liveDeps.store.bot(row.botId)?.name } : { kind: "vault", name: "card scan" },
      changed: [`${row.tool}:${row.access}`],
      actor: { kind: "person", principalId: row.person, via: "sagax" }
    })
  });
  return phoneTools;
}

export function buildMasteryFrameLookups({ achievementThreadPerson, masteryThreadModel, autoTurnsByThread, masteryPrice, listedRoutine, effectiveBotOwner }: Record<string, any>, liveDeps: Record<string, any>) {
  const masteryFrameLookups: Parameters<typeof masteryFrameFacts>[1] = {
    threadPerson: (threadId) => achievementThreadPerson(threadId),
    threadBot: (threadId) => liveDeps.store.botByThread(threadId)?.id ?? null,
    threadModel: masteryThreadModel,
    autoCheaper: (threadId) => {
      const auto = autoTurnsByThread.get(threadId);
      const bot = auto ? liveDeps.store.botByThread(threadId) : undefined;
      if (!auto || !bot) return null;
      const picked = masteryPrice(auto.entry.model);
      const own = masteryPrice(bot.modelSelection?.model);
      if (picked !== null && own !== null) return picked < own;
      return liveDeps.store.taskByThread(bot.id, threadId)?.autoModel?.tier === "fast";
    },
    routine: (routineId, run) => {
      const routine = listedRoutine(liveDeps.routines, routineId);
      const botId = typeof run.botId === "string" ? run.botId : routine?.botId;
      const bot = botId ? liveDeps.store.bot(botId) : undefined;
      const runAs = typeof run.runAs === "string" ? run.runAs : routine?.runAs;
      return { person: runAs || (bot ? effectiveBotOwner(bot) : null) || null, ...(botId ? { botId } : {}), continuity: routine?.continuity === true };
    }
  };
  return masteryFrameLookups;
}

export function buildReadBotSkillFile({
  readSkillFile, listSkills, skillsLibraryEnabled, cfg, readLibrarySkillFile, listNativeSkillsForTurn,
  readNativeSkillFile,
}: Record<string, any>) {
  const readBotSkillFile = (bot: BotRecord, name: string): string | null => {
    const own = readSkillFile(bot.id, name);
    if (own !== null) return own;
    // A private listing whose stored bytes no longer verify must not fall
    // through to a same-named library or native skill: private wins collisions.
    if (listSkills(bot.id).some((skill) => skill.name === name)) return null;
    if (skillsLibraryEnabled(cfg) && bot.assignedSkills?.includes(name)) return readLibrarySkillFile(name);
    const native = listNativeSkillsForTurn(bot, bot.threadId).find((skill) => skill.name === name);
    return native ? readNativeSkillFile(native) : null;
  };
  return readBotSkillFile;
}

export function buildPersonalProviderInstances({ PersonalProviderInstances, registry, decorateHostedProvider, bus, IDENTITY, accountOwnerOf, cfg }: Record<string, any>, liveDeps: Record<string, any>) {
  const personalProviderInstances = new PersonalProviderInstances({
    inUse: (id) => [...liveDeps.runningTurnEngines.values()].some((engine) => engine.instanceId === id),
    load: async (configs) => {
      await registry.load(configs, decorateHostedProvider);
      bus.attach(Object.keys(configs).flatMap((id) => registry.get(id) ?? []));
    },
    remove: async (id) => { bus.detach(id); await registry.dispose(id); },
    // #4435: an account a person added on an organization server is theirs
    // (a solo server has one person: nothing to tell apart)
    accountOwner: (id) => IDENTITY.kind === "perspicax" ? accountOwnerOf(cfg.instances, id) : undefined
  });
  return personalProviderInstances;
}

export function buildMachineRuns({ createMachineRuns, registry, bus }: Record<string, any>) {
  const machineRuns = createMachineRuns({
    engine(instanceId) {
      // The named engine on this computer, or pi (its PI_CODING_AGENT_DIR,
      // otherwise ~/.pi/agent) when that name is not installed here.
      const named = registry.get(instanceId);
      const instance = named ?? registry.instances().find((entry) => entry.driverKind === "piAgent");
      return instance ? instance.adapter : null;
    },
    subscribe: (listener) => bus.subscribe(listener)
  });
  return machineRuns;
}

export function buildManagedDesktop({
  ManagedDesktopProviders, registry, DATA_DIR, stopCompanyInstances, broadcast, configStatus,
  resyncOpenCodeProviderKeys, bus,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const managedDesktop = new ManagedDesktopProviders({
    registry,
    dataDirectory: DATA_DIR,
    beforeReplace: stopCompanyInstances,
    // Ids became stable across re-enrolment; carry old references forward once.
    migrate: aliases => { liveDeps.store.renameInstances(new Map(aliases.map(({ from, to }) => [from, to]))); },
    onAvailability: () => {
      broadcast({ kind: "config", ...configStatus() });
      resyncOpenCodeProviderKeys();
    },
    afterReplace: ids => {
      for (const id of liveDeps.providerInstancesChanging) if (managedDesktop.owns(id)) liveDeps.providerInstancesChanging.delete(id);
      bus.attach(ids.flatMap(id => { const instance = registry.get(id); return instance ? [instance] : []; }));
      // Existing renderer config events refresh /api/instances as well, so
      // Company grants and revocations appear without reloading the window.
      broadcast({ kind: "config", ...configStatus() });
      resyncOpenCodeProviderKeys();
    }
  });
  return managedDesktop;
}

export function buildSharedComputerControl({ SharedComputerControl, turnResources, botComputerControlSnapshot, activeInternalGenerationByThread }: Record<string, any>, liveDeps: Record<string, any>) {
  // does not count.
  const sharedComputerControl = new SharedComputerControl(turnResources, {
    personHolding: () => liveDeps.store.bots.some(bot => bot.computer === "local" && botComputerControlSnapshot(bot.id).held),
    describe: (owner) => {
      const bot = liveDeps.store.botByThread(owner.threadId);
      return {
        name: bot?.name ?? liveDeps.store.groupByThread(owner.threadId)?.name,
        live: activeInternalGenerationByThread.get(owner.threadId) === owner.generation
      };
    }
  });
  return sharedComputerControl;
}

export function buildBrowserRuntime({
  BrowserRuntime, browserSessionBots, xPostCard, browserSessionThreads, browserEgress, IDENTITY, webBotAuthScope,
  browserOwner, webBotAuthStore, visitTarget, signedVisits, signatureStillCovers, signBrowserVisit,
  applySignedBrowserHeaders, browserRuntimeEnv, closeBrowserSession, setBrowserViewport, pauseBrowserStream,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const browserRuntime = new BrowserRuntime({
    // A bot's browser is on a signed-in x.com page: that account is who its posts go out as (#4895).
    onXAccount: (session, account) => { const botId = browserSessionBots.get(session); if (botId) xPostCard().learnAccount(botId, account); },
    // ... and one made by clicking Post there, with no X tool call, gets its Posted card all the same.
    onXPost: (session, post) => { const botId = browserSessionBots.get(session); const threadId = browserSessionThreads.get(session); if (botId && threadId) xPostCard().browserPost(botId, threadId, post); },
    egressNotice: (session) => browserEgress.takeNotice(session),
    // Sign the bot's own browser visits unless this person turned it off.
    // The person's attached browser (CDP) is not the bot's. A failed signature
    // does not block the page. The header is not a login. The signature covers
    // this host and this path, and it is refreshed when the host changes or
    // when it is about to expire, not on every navigation of the same host.
    signNavigation: async ({ session, spec, url }) => {
      if (spec.env.AGENT_BROWSER_CDP) return;
      if (url !== "" && !/^https?:\/\//i.test(url)) return;
      const organization = IDENTITY.kind === "perspicax";
      const scope = webBotAuthScope(organization, organization ? browserOwner(session) : null);
      if (!scope || !webBotAuthStore.enabled(scope)) return;
      const now = Date.now();
      const target = url ? visitTarget(url) : null;
      const cached = signedVisits.get(session);
      if (target && signatureStillCovers(cached, target, now)) return;
      if (!target) {
        if (cached && cached.expiresAtMs > now + 5_000) return;
        return;
      }
      const signed = signBrowserVisit(webBotAuthStore.material(scope), now, target);
      await applySignedBrowserHeaders(spec.command, browserRuntimeEnv({ ...spec.env, AGENT_BROWSER_SESSION: session }), signed.headers);
      signedVisits.set(session, { authority: signed.authority, path: signed.path, expiresAtMs: signed.expiresAtMs });
    },
    // The bot's restart_browser tool. An open Browser panel watched the old
    // browser; drop its stream the way the panel's own Restart button does.
    closeBrowser: async (session, spec) => {
      const closed = await closeBrowserSession(spec.command, browserRuntimeEnv({ ...spec.env, AGENT_BROWSER_SESSION: session }));
      if (closed) { signedVisits.delete(session); liveDeps.browserLive.closeForSession(session); liveDeps.browserNetworkDebug.clearSession(session); }
      return closed;
    },
    applyViewport: (spec) => setBrowserViewport(spec.command, spec.env),
    // fill_credential's write runs with the engine's live stream off (it
    // broadcasts every command); the Browser panel picks the stream up again.
    pauseStream: (session, spec) => pauseBrowserStream(spec.command, { ...spec.env, AGENT_BROWSER_SESSION: session })
  });
  return browserRuntime;
}

export function buildBrowserSweep({
  BrowserSweep, browserEngineStatus, browserEngineAttachCdpUrl, cfg, isTemporaryBrowserSession,
  usedBrowserSessions, browserSessionId, currentBrowserSession, confidentialBrowserSession, turnResources,
  browserRuntime, browserIdleMs,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // person's own and is never closed.
  const browserSweep = new BrowserSweep({
    // With a Chrome address configured every browser is attached to the person's own Chrome: none is ours to close.
    engine: () => { const engine = browserEngineStatus(); return engine.kind === "ready" && !browserEngineAttachCdpUrl(cfg) ? engine.binaryPath : null; },
    owns: (session) => isTemporaryBrowserSession(session) || usedBrowserSessions.has(session) || liveDeps.store.bots.some((bot) => browserSessionId(bot.id, "") === session)
      || (cfg.browserProfiles ?? []).some((profile) => currentBrowserSession("", profile.id) === session)
      // A confidential thread's throwaway browser a crash left: its cookies must not outlive it.
      || (session.startsWith("conf-") && liveDeps.store.bots.some((bot) => (bot.tasks ?? []).some((task) => task.confidential === true
        && session.startsWith(confidentialBrowserSession(task.threadId, ""))))),
    live: (session) => usedBrowserSessions.has(session),
    held: (session) => !turnResources.free(`browser:${session}`),
    closeIdle: (session) => {
      const spec = usedBrowserSessions.get(session);
      return spec?.env.AGENT_BROWSER_CDP ? Promise.resolve(false) : browserRuntime.closeIfIdle(session, browserIdleMs(cfg), spec);
    },
    launchEnv: (session) => usedBrowserSessions.get(session)?.env
  });
  return browserSweep;
}

export function buildMyChrome({
  MyChromeService, DATA_DIR, IDENTITY, usedBrowserSessions, isMyChromeSession, browserRuntime,
  closeBrowserSession, browserRuntimeEnv,
}: Record<string, any>) {
  // organization server never offers it unless its my-chrome.json says so.
  const myChrome = new MyChromeService({
    dataDir: DATA_DIR,
    organization: IDENTITY.kind === "perspicax",
    onStopped: async () => {
      // Stop ends the engines' sessions too, so nothing reconnects on its own.
      await Promise.allSettled([...usedBrowserSessions].filter(([session]) => isMyChromeSession(session)).map(async ([session, spec]) => {
        myChrome.memory.forget(session);
        await browserRuntime.close(session);
        // The engine's daemon too: "close" on an attached Chrome leaves Chrome open.
        await closeBrowserSession(spec.command, browserRuntimeEnv({ ...spec.env, AGENT_BROWSER_SESSION: session }), 4_000);
      }));
    }
  });
  return myChrome;
}
