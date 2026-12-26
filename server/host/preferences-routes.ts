// @ts-nocheck

export function registerThreadFilePinRoutesGroup({
  ROUTES, createThreadFilePinRoutes, store, threadFileRefsFor, threadFilePins, createBotHistoryRoutes,
  ownerOrAdminOf, wireBot, broadcast, createBotAnalyticsRoutes, DATA_DIR, listedBotVisible, usageViewerOf,
  operatorPrices, cfg, personDisplayName, principals, routineTimeZone, localPrincipalId,
  createConnectorStatusRoutes, createBotSendStateRoutes, requestedTaskBot, sendStateFor, speakerFor,
  fixSendState, createRoutineWatchCheckRoutes, routineWatchDeps, hiddenRoutineTarget, visibleTo, viewerFor,
  routineNeedsRun, NEEDS_RUN, listedRoutineWhere, effectiveRunAs, routineActor,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // own subscription sign-in, in their own login directory.
  ROUTES.push(createThreadFilePinRoutes({
    hasConversation: (threadId) => Boolean(store.botByThread(threadId) || store.groupByThread(threadId)),
    hasFile: (threadId, fileId) => threadFileRefsFor(threadId).some((candidate) => candidate.id === fileId),
    setPin: (threadId, fileId, pinned) => threadFilePins.set(threadId, fileId, pinned)
  }));
  ROUTES.push(createBotHistoryRoutes<BotRecord, ReturnType<typeof wireBot>>({
    bot: (id) => store.bot(id) ?? undefined,
    mayManage: (auth, bot) => ownerOrAdminOf(auth, bot),
    setSoul: (id, soul) => store.setSoul(id, soul) ?? undefined,
    wireBot: (bot) => wireBot(bot),
    broadcast: (event) => broadcast(event)
  }));

  // The bot's analytics (server/routes/bot-analytics.ts): the ledger rows of
  // the bot over 7, 30 or 90 days. Owner, edit holder or admin read every
  // row; another person who sees the bot reads their own turns only.
  ROUTES.push(createBotAnalyticsRoutes<BotRecord>({
    dataDir: DATA_DIR,
    bot: (id) => store.bot(id) ?? undefined,
    sees: (auth, bot) => auth.kind === "loopback" || listedBotVisible(bot, auth.session.principalId),
    seesAll: (auth, bot) => ownerOrAdminOf(auth, bot),
    viewer: (auth) => usageViewerOf(auth),
    prices: operatorPrices,
    currency: () => cfg.billing?.currency ?? "USD",
    runs: (botId) => (liveDeps.routines?.listRunsForBot(botId) ?? []).filter((run) => run.target !== "room-goal"),
    personName: (principalId) => personDisplayName(principals.byId(principalId)) || "",
    timeZone: () => routineTimeZone(),
    localPrincipalId: () => localPrincipalId()
  }));
  ROUTES.push(createConnectorStatusRoutes({ perspicax: () => liveDeps.perspicaxReach?.status() ?? null }));
  ROUTES.push(createBotSendStateRoutes({
    requestedTaskBot: (botId, threadId) => requestedTaskBot(botId, threadId),
    sendStateFor: (bot, auth) => sendStateFor(bot, speakerFor(auth)),
    fixSendState: (bot, fix) => fixSendState(bot, fix)
  }));
  ROUTES.push(createRoutineWatchCheckRoutes({
    watchDeps: routineWatchDeps,
    hasBot: (botId) => Boolean(store.bot(botId)),
    hiddenTarget: (auth, path, botId) => hiddenRoutineTarget({ botId }, visibleTo(viewerFor(auth, path))),
    needsRun: (auth, botId) => routineNeedsRun(auth, botId),
    needsRunBody: NEEDS_RUN,
    routine: (routineId, botId) => listedRoutineWhere(liveDeps.routines, (routine) => routine.id === routineId && routine.botId === botId),
    effectiveRunAs: (routine) => effectiveRunAs(routine),
    actorPrincipalId: (auth) => routineActor(auth)?.actorPrincipalId
  }));
}

export function registerDirectGrantRoutes({
  ROUTES, createDirectGrantRoutes, store, botGrants, effectiveBotOwner, channelActorId, personBotsReadOnly,
  IDENTITY, callerCan, permissionRefusal, principalIdFor, principals, isPrincipalId, resolveOrgGrantee, orgAudit,
  auditBotTarget, orgAuditActor, broadcast, wireBot, audienceChanged,
}: Record<string, any>) {
  ROUTES.push(createDirectGrantRoutes({
    bot: (id) => store.bot(id) ?? undefined,
    // The slice 3 routes speak directGrants: user grants at level use; every
    // other grant (teams, higher levels of people still listed) is kept.
    patchBot: (id, patch) => {
      const bot = store.bot(id);
      if (!bot) return null;
      const kept = botGrants(bot);
      const wanted = new Set(patch.directGrants.map((entry) => `user:${entry.trim().toLowerCase()}`));
      const next = kept.filter((grant) => !grant.target.startsWith("user:") || wanted.has(grant.target));
      for (const target of wanted) {
        if (!next.some((grant) => grant.target === target)) next.push({ target, level: "use", by: effectiveBotOwner(bot), at: Date.now() });
      }
      return store.setBotGrants(id, next);
    },
    actorId: channelActorId,
    botsReadOnly: (actorId) => personBotsReadOnly(actorId),
    shareRefusal: (auth) => (IDENTITY.kind !== "perspicax" || callerCan(auth, "sharing.grants") ? null : permissionRefusal("sharing.grants")),
    // Called only once the actor owns the bot: resolving an email may create
    // its principal. Anything that is not a principal id or an account email
    // is refused.
    resolveUserId: (ref) => {
      const id = principalIdFor(ref, principals);
      return isPrincipalId(id) ? id : null;
    },
    ...(IDENTITY.kind === "perspicax" ? { resolveOrgPerson: resolveOrgGrantee } : {}),
    audit: (auth, row) => orgAudit({
      category: "rights", action: row.action, target: auditBotTarget(row.botId),
      ...(row.action === "direct_grant.add" ? { after: { target: `user:${row.userId}`, level: "use" } } : { before: { target: `user:${row.userId}`, level: "use" } }),
      actor: orgAuditActor(auth)
    }),
    // A grant added or removed: every member stream reconnects to a fresh
    // snapshot of what that person may see (the per-frame filter already
    // stops the bot's frames), and the owner's list gets the bot's new grants.
    onChanged: (botId) => {
      const bot = store.bot(botId);
      if (bot) broadcast({ kind: "bot", bot: wireBot(bot) });
      audienceChanged();
    }
  }));
}

export function registerOrgImportRouteGroup({
  ROUTES, createOrgImportRoute, IDENTITY, botCreationAllowed, importTeamBackup, store, defaultSelection,
  sectionChannels, settleMemberAutoLevels, broadcast, publicBot, publicGroupState, transcriptPage,
  audienceChanged, orgAudit, orgAuditActor, createOrgBotForceRoutes, orgAdminCaller, callerCan, mayActOnPerson,
  botFacts, actorPrincipalId, forceStopBot, deleteBotWithLifecycle, principals, personDisplayName, notify,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // Slice 8: "Bring bots from a solo Sagax" (a solo server answers 403).
  ROUTES.push(createOrgImportRoute({
    organization: IDENTITY.kind === "perspicax",
    mayCreateBots: botCreationAllowed,
    importCopy: async ({ document, importer, people }) => {
      const imported = importTeamBackup(store, liveDeps.routines!, document.backup, await defaultSelection(), {
        ownerUserId: importer,
        groupHumanIds: (key) => people.groupsHumans[key],
        routineRunAs: (index) => people.routinesRunAs[index],
        ...(sectionChannels ? { sectionChannels } : {})
      });
      settleMemberAutoLevels(imported.bots.map((bot) => bot.id));
      for (const bot of imported.bots) broadcast({ kind: "bot", bot: publicBot(store.bot(bot.id) ?? bot) });
      for (const group of imported.groups) broadcast({ kind: "group", group: { ...publicGroupState(group), ...transcriptPage(group.threadId, undefined) } });
      audienceChanged();
      return {
        bots: imported.bots.map((bot) => ({ id: bot.id, name: bot.name, section: bot.section ?? "" })),
        groups: imported.groups.map((group) => ({ id: group.id, name: group.name })),
        routines: imported.routines.map((routine) => ({ id: routine.id, name: routine.name }))
      };
    },
    audit: (auth, details) => orgAudit({
      category: "org", action: "org.import", target: { kind: "server" }, after: { ...details }, actor: orgAuditActor(auth)
    })
  }));
  // Admin force actions on any bot (Settings > Organization > Sharing).
  ROUTES.push(createOrgBotForceRoutes({
    organization: IDENTITY.kind === "perspicax",
    isAdmin: (auth) => orgAdminCaller(auth) || callerCan(auth, "people.manage"),
    mayActOn: mayActOnPerson,
    bot: (id) => {
      const bot = store.bot(id);
      return bot ? { id: bot.id, name: bot.name, ownerPrincipalId: botFacts(bot).ownerPrincipalId } : null;
    },
    actorId: actorPrincipalId,
    stop: forceStopBot,
    remove: (botId) => deleteBotWithLifecycle(botId),
    audit: (auth, action, bot) => orgAudit({
      category: "bot", action, target: { kind: "bot", id: bot.id, name: bot.name },
      before: { ownerPrincipalId: bot.ownerPrincipalId }, actor: orgAuditActor(auth)
    }),
    notifyOwner: (bot, action, auth) => {
      const admin = principals.byId(actorPrincipalId(auth));
      const who = admin ? personDisplayName(admin) || "An admin" : "An admin";
      notify({
        kind: "admin-action", botId: bot.id, botName: bot.name, threadId: store.bot(bot.id)?.threadId ?? "",
        title: action === "stop" ? `${bot.name} was stopped by an admin` : `${bot.name} was deleted by an admin`,
        body: action === "stop" ? `${who} stopped all of its work.` : `${who} deleted this bot.`,
        audience: [bot.ownerPrincipalId]
      });
    }
  }));
}

export function registerPhoneToolRoutes({
  ROUTES, createPhoneToolRoutes, phoneTools, actorPrincipalId, isBotActSession, phoneConnectionTransport,
  ipcPeer, store, sessions,
}: Record<string, any>) {
  // device session; never a bot's session, a browser, or a service.
  ROUTES.push(createPhoneToolRoutes({
    broker: () => phoneTools,
    // Only native clients (review of #960): a phone the companion vouched for,
    // or the native app's bearer session (never a browser's cookie, a bot's
    // session or an ephemeral one). The transport is the connection's own.
    phone: (req, auth) => {
      const person = actorPrincipalId(auth);
      if (!person) return null;
      if (auth.kind === "loopback") {
        const device = req.headers["x-openmausbot-companion-device"];
        if (req.headers["x-openmausbot-companion"] !== "1" || typeof device !== "string" || !/^[\w-]{1,128}$/.test(device)) return null;
        const transport = req.headers["x-openmausbot-companion-transport"] === "protected" ? "protected" as const : "local" as const;
        return { person, deviceId: `companion:${device}`, transport };
      }
      if (auth.via !== "bearer" || auth.session.ephemeral || isBotActSession(auth.session)) return null;
      const forwarded = req.headers["x-forwarded-proto"];
      const transport = phoneConnectionTransport({
        encrypted: Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted),
        ipc: ipcPeer(req),
        remoteAddress: req.socket?.remoteAddress,
        forwardedProto: Array.isArray(forwarded) ? forwarded[0] : forwarded
      });
      return { person, deviceId: `session:${auth.session.id}`, transport };
    },
    botName: (botId) => store.bot(botId)?.name,
    live: (auth) => auth.kind !== "session" || sessions.isLive(auth.session.id)
  }));
}

export function registerDeviceSettingRoutesGroup({
  ROUTES, createDeviceSettingRoutes, deviceSettings, remoteCallerIsAgent, isBotActSession, actorPrincipalId,
  DEVICE_REQUEST_KEYS, IDENTITY, isSyncedPreference, savePersonPreferences, userPreferenceStore,
  createPhoneCardScanRoutes, phoneTools, cardScanRequester, DESKTOP_MANAGED, secureTokenMatch,
  createPushDeviceRoutes, pushDevices, androidPushDevices, fcmConfig, pushHub, apnsConfig,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createDeviceSettingRoutes({
    broker: () => deviceSettings,
    // the person's own app: never a bot's act replay, a short-lived copy or a service
    app: (req, auth) => {
      if (remoteCallerIsAgent(req, auth)) return null;
      if (auth.kind === "session" && isBotActSession(auth.session)) return null;
      const person = actorPrincipalId(auth);
      if (!person) return null;
      return { person, appId: auth.kind === "session" ? `session:${auth.session.id}` : "loopback" };
    },
    person: (auth) => actorPrincipalId(auth) || null,
    isKey: (key) => DEVICE_REQUEST_KEYS.has(key),
    saveSynced: (person, key, value) => {
      if (IDENTITY.kind !== "perspicax" || !isSyncedPreference(key)) return false;
      savePersonPreferences(person, () => userPreferenceStore.merge(person, { [key]: value }, []));
      return true;
    }
  }));
  // "Scanner avec l'iPhone" (row 84): the person at their own computer asks
  // their phone to read a card; told apart by the session (cardScanRequester),
  // never by a header a phone could send.
  ROUTES.push(createPhoneCardScanRoutes({
    broker: () => phoneTools,
    desktop: (req, auth) => {
      const owner = req.headers["x-openmausbot-desktop-owner"];
      return cardScanRequester({
        person: actorPrincipalId(auth),
        auth: auth.kind === "loopback"
          ? "loopback"
          : auth.session.ephemeral || isBotActSession(auth.session) ? "bot" : auth.via === "bearer" ? "bearer" : "cookie",
        desktopManaged: DESKTOP_MANAGED && Boolean(liveDeps.desktopMutationToken),
        desktopOwnerHeader: secureTokenMatch(typeof owner === "string" ? owner : undefined, liveDeps.desktopMutationToken ?? "")
      });
    }
  }));
  // This person's phones for APNs pushes (server/routes/push-devices.ts).
  ROUTES.push(createPushDeviceRoutes({
    person: (auth) => actorPrincipalId(auth) || undefined,
    store: pushDevices,
    android: { store: androidPushDevices, configured: () => fcmConfig.configured },
    configured: () => pushHub.enabled,
    defaultEnvironment: () => (apnsConfig.configured ? apnsConfig.config.environment : "production")
  }));
}

export function registerPttChannelRoutesGroup({
  ROUTES, createPttChannelRoutes, actorPrincipalId, pttChannels, store, IDENTITY, authzViewerFromId, canOnBot,
  botFacts, apnsConfig, createAppAttestRoutes, appAttestStore, DEFAULT_APNS_TEAM_ID, DEFAULT_APNS_BUNDLE_ID,
  createPushActivityRoutes, pushActivities, liveActivityHub,
}: Record<string, any>) {
  ROUTES.push(createPttChannelRoutes({
    person: (auth) => actorPrincipalId(auth) || undefined,
    store: pttChannels,
    mayUseBot: (person, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      if (IDENTITY.kind !== "perspicax") return true;
      const viewer = authzViewerFromId(person);
      return Boolean(viewer && canOnBot(viewer, "bot.use", botFacts(bot)));
    },
    defaultEnvironment: () => (apnsConfig.configured ? apnsConfig.config.environment : "production")
  }));
  // App Attest: a phone attests its key and proves it on sign-in; log only.
  ROUTES.push(createAppAttestRoutes({
    person: (auth) => actorPrincipalId(auth) || undefined,
    store: appAttestStore,
    appId: () => {
      const team = (process.env.SAGAX_APNS_TEAM_ID?.trim() || DEFAULT_APNS_TEAM_ID).toUpperCase();
      const bundle = process.env.SAGAX_APNS_BUNDLE_ID?.trim() || DEFAULT_APNS_BUNDLE_ID;
      return `${team}.${bundle}`;
    }
  }));
  ROUTES.push(createPushActivityRoutes({
    person: (auth) => actorPrincipalId(auth) || undefined,
    store: pushActivities,
    configured: () => liveActivityHub.enabled,
    defaultEnvironment: () => (apnsConfig.configured ? apnsConfig.config.environment : "production")
  }));
}

export function registerReachMeRoutes({
  ROUTES, createReachMeRoutes, actorPrincipalId, reachMePerson, store, reachMeSettings, pushHub, pushDevices,
  androidPushDevices, reachMeService, reachMeTelegram, reachMeWhatsApp,
}: Record<string, any>) {
  ROUTES.push(createReachMeRoutes({
    person: (auth) => {
      const id = actorPrincipalId(auth);
      return id ? reachMePerson(id) : undefined;
    },
    bot: (id) => store.bot(id),
    settings: reachMeSettings,
    channelStatus: (person, botId) => ({
      push: { ready: pushHub.enabled && (pushDevices.list(person).length + androidPushDevices.list(person).length) > 0, devices: pushDevices.list(person).length + androidPushDevices.list(person).length, ...(pushHub.enabled ? {} : { reason: "Phone notifications are not set up on this server." }) },
      sms: reachMeService!.channelStatus("sms", person, botId),
      teams: reachMeService!.channelStatus("teams", person, botId),
      telegram: { ...reachMeService!.channelStatus("telegram", person, botId), ...reachMeTelegram.view(person, botId) },
      whatsapp: { ...reachMeService!.channelStatus("whatsapp", person, botId), ...reachMeWhatsApp!.view(person, botId) }
    }),
    telegram: reachMeTelegram,
    whatsapp: reachMeWhatsApp
  }));
}

export function registerPresenceRoutesGroup({
  ROUTES, createPresenceRoutes, IDENTITY, presenceViewer, orgDirectoryEntries, principals, presence,
  presenceHiddenFor, createLimitResetRoutes, limitReset, SERVER_LIMIT_SCOPE, isPrincipalId, personPayer,
  limitScopeFor, routineRequests, store, botThreadReadable, channelFilterViewerId, routineActor, turnPerson,
  runningTurnEngines, engineLabel, registry, limitFailover, createRoutineAlwaysChoicesRoutes, routineAnswerScope,
  alwaysChoices, signalLedger, forgetAlwaysChoice, createRoutineAwayRoutes, localRoutineAway, routineAwayVerdict,
  listedRoutine, effectiveRunAs, routineOnWire, createRoutineBulkRoutes, visibleTo, viewerFor,
  hiddenRoutineTarget, routineNeedsRun, patchRoutineAs, deleteRoutineAs, createRoutineFolderRoutes,
  createRoutineOutcomeRoutes, createWebSearchRoutes, webSearchStore, webSearchScope, sessionPrincipal,
  webSearchAddressRefusal, createMemesRoutes, memeStore, memeScope, localPrincipalId, createWebBotAuthRoutes,
  webBotAuthStore, webBotAuthScope, personSearchRoutes, createGrokBridgeRoutes, grokBridgeService,
  grokBridgeStore,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createPresenceRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    viewer: presenceViewer,
    people: () => {
      if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxDirectory) return [];
      return orgDirectoryEntries(IDENTITY.issuer, liveDeps.perspicaxDirectory.people(), (iss, sub) => principals.bySubject(iss, sub))
        .filter((entry) => !entry.service && !entry.disabled)
        .map((entry) => entry.principalId);
    },
    view: (principalId) => presence.view(principalId),
    hidden: presenceHiddenFor,
    heartbeat: (principalId, sessionId, beat) => presence.heartbeat(principalId, sessionId, beat)
  }));
  // "Only when I'm here" routines (server/routines/routine-away.ts, routes/routine-away.ts).
  ROUTES.push(createLimitResetRoutes({
    limits: (auth) => {
      if (IDENTITY.kind !== "perspicax") return limitReset.view(SERVER_LIMIT_SCOPE, () => SERVER_LIMIT_SCOPE);
      const principalId = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() || "" : "";
      if (!isPrincipalId(principalId)) return limitReset.view(SERVER_LIMIT_SCOPE, () => SERVER_LIMIT_SCOPE);
      return limitReset.view(personPayer(principalId), (engine) => limitScopeFor(principalId, engine));
    },
    routines: liveDeps.routines!,
    requests: routineRequests,
    threadTitle: (botId, threadId, auth) => {
      const bot = store.bot(botId);
      return bot && botThreadReadable(bot, threadId, channelFilterViewerId(auth)) ? store.taskByThread(botId, threadId)?.title ?? null : null;
    },
    person: (auth, _botId, threadId) => IDENTITY.kind === "perspicax" ? routineActor(auth)?.actorPrincipalId ?? turnPerson.conversation(threadId) : undefined,
    threadEngine: (botId, threadId) => {
      const live = runningTurnEngines.get(threadId)?.instanceId;
      if (live) return live;
      const task = store.taskByThread(botId, threadId);
      return task?.modelSelection?.instanceId ?? store.bot(botId)?.modelSelection?.instanceId;
    },
    engineName: (engine) => engineLabel(engine, registry.get(engine) ?? undefined),
    heldUntil: (botId, threadId) => limitFailover.heldUntil(botId, threadId)
  }));
  // #4558: the person's "always" choices on a routine's cards
  // (routes/routine-always-choices.ts, proactive/answer-learning.ts).
  ROUTES.push(createRoutineAlwaysChoicesRoutes({
    scopeOf: (id) => {
      const routine = liveDeps.routines?.routineById(id);
      return routine ? routineAnswerScope(routine) : undefined;
    },
    list: (scope) => alwaysChoices(signalLedger, scope),
    forget: (scope, id) => forgetAlwaysChoice(signalLedger, scope, id),
  }));
  ROUTES.push(createRoutineAwayRoutes<Routine>({
    organization: () => IDENTITY.kind === "perspicax",
    beat: (beat) => {
      localRoutineAway.beat(beat, Date.now());
      return localRoutineAway.verdict(Date.now());
    },
    verdict: (auth) => routineAwayVerdict(auth.kind === "session" ? auth.session.principalId?.trim() || undefined : undefined),
    routineFor: (auth, id) => {
      const routine = listedRoutine(liveDeps.routines, id);
      if (!routine) return undefined;
      if (auth.kind !== "session" || auth.scopes.includes("admin")) return routine;
      const viewer = auth.session.principalId?.trim().toLowerCase();
      return viewer && effectiveRunAs(routine)?.toLowerCase() === viewer ? routine : undefined;
    },
    clear: (id) => liveDeps.routines?.clearAwaySkips(id) ?? null,
    onWire: (routine) => routineOnWire(routine)
  }));
  // Several routines of one bot on, off or deleted at once (2026-10-29,
  // server/routes/routine-bulk.ts): each one by its own PATCH or DELETE code.
  ROUTES.push(createRoutineBulkRoutes({
    access: (auth, botId) => {
      const visible = visibleTo(viewerFor(auth, "/api/routines/bulk"));
      if (!store.bot(botId) || hiddenRoutineTarget({ botId }, visible)) return "hidden";
      return routineNeedsRun(auth, botId) ? "needs_run" : "ok";
    },
    routines: () => liveDeps.routines?.listRoutines() ?? null,
    patch: (auth, req, id, enabled) => patchRoutineAs(auth, req, id, { enabled }),
    remove: (auth, id) => deleteRoutineAs(auth, id)
  }));
  // Routine folders (server/routes/routine-folders.ts): whoever may change a
  // bot's routines arranges their folders, no admin right.
  ROUTES.push(createRoutineFolderRoutes<Routine>({
    access: (auth, botId) => {
      const visible = visibleTo(viewerFor(auth, "/api/routines/folders"));
      if (!store.bot(botId) || hiddenRoutineTarget({ botId }, visible)) return "hidden";
      return routineNeedsRun(auth, botId) ? "needs_run" : "ok";
    },
    manager: () => liveDeps.routines ?? null,
    onWire: (routine) => routineOnWire(routine)
  }));
  // Routine outcomes (#4098, server/routes/routine-outcomes.ts): group routines
  // under a named result; same right as changing the bot's routines.
  ROUTES.push(createRoutineOutcomeRoutes<Routine>({
    access: (auth, botId) => {
      const visible = visibleTo(viewerFor(auth, "/api/routines/outcomes"));
      if (!store.bot(botId) || hiddenRoutineTarget({ botId }, visible)) return "hidden";
      return routineNeedsRun(auth, botId) ? "needs_run" : "ok";
    },
    manager: () => liveDeps.routines ?? null,
    onWire: (routine) => routineOnWire(routine)
  }));
  // The person's web search provider and key (server/routes/web-search.ts):
  // their own, no admin right, on a solo or an organization server.
  ROUTES.push(createWebSearchRoutes({
    store: webSearchStore,
    scope: (auth) => webSearchScope(IDENTITY.kind === "perspicax", sessionPrincipal(auth)),
    refuseAddress: webSearchAddressRefusal
  }));
  ROUTES.push(createMemesRoutes({
    store: memeStore,
    scope: (auth) => memeScope(IDENTITY.kind === "perspicax", sessionPrincipal(auth)),
    owner: (auth) => IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) : localPrincipalId(),
  }));
  ROUTES.push(createWebBotAuthRoutes({
    store: webBotAuthStore,
    scope: (auth) => webBotAuthScope(IDENTITY.kind === "perspicax", sessionPrincipal(auth))
  }));
  // The person's own research runs (server/routes/research.ts): theirs, no admin right.
  ROUTES.push(personSearchRoutes.person);
  // Linked Grok (#2193): the person's own webhook URL and sealed key.
  ROUTES.push(createGrokBridgeRoutes({
    service: grokBridgeService,
    store: grokBridgeStore,
    principal: (auth) => sessionPrincipal(auth),
  }));
}

export function registerBotTailscaleRoutesGroup({
  ROUTES, createBotTailscaleRoutes, botTailscaleService, botTailscaleScopeFor, IDENTITY, sessionPrincipal,
  ownIntegrationsRefusal, createOpenApiRoutes, openApiStore, openApiScope, createWorkflowRoutes, workflowStore,
  workflowCallerScope, workflowOwned, store,
}: Record<string, any>) {
  // private tailnet. No admin for a personal connection.
  ROUTES.push(createBotTailscaleRoutes({
    service: botTailscaleService,
    scope: (auth) => botTailscaleScopeFor(IDENTITY.kind === "perspicax", sessionPrincipal(auth)),
    ownIntegrationsRefusal,
  }));
  ROUTES.push(createOpenApiRoutes({
    store: openApiStore,
    scope: (auth) => openApiScope(IDENTITY.kind === "perspicax", sessionPrincipal(auth))
  }));
  ROUTES.push(createWorkflowRoutes({
    store: workflowStore,
    scope: workflowCallerScope,
    owns: workflowOwned,
    deliver: (bot, thread, text) => {
      const record = store.bot(bot);
      if (!record) return;
      if (record.threadId !== thread && !record.tasks?.some((task) => task.threadId === thread)) return;
      store.appendMessage(thread, { role: "bot", kind: "text", text });
    },
    now: () => Date.now()
  }));
}

export function registerHealthReportRoutesGroup({
  ROUTES, createHealthReportRoutes, readFileSync, join, DATA_DIR, createUsageMeterRoutes, usageMeter,
  usageMeterScope, IDENTITY, sessionPrincipal, createCredentialConfirmRoutes, confirmPaidKey,
  createPersonSettingsRoutes, personSettings, personSettingsOwner, actorPrincipalId, store, recordedBotOwner,
  broadcast, configStatus, forgetBrowserProfile,
}: Record<string, any>) {
  ROUTES.push(createHealthReportRoutes({
    read: () => {
      try { return readFileSync(join(DATA_DIR, "health-reports", "latest.md"), "utf8"); } catch { return null; }
    }
  }));
  // The person's usage measure (server/routes/usage-meter.ts): off until they
  // turn it on. Their own switch, no admin right, on a solo or an organization server.
  ROUTES.push(createUsageMeterRoutes({
    meter: usageMeter,
    scope: (auth) => usageMeterScope(IDENTITY.kind === "perspicax", sessionPrincipal(auth))
  }));
  // A person's own Experimental switches and browser profiles (#1098,
  // server/routes/person-settings.ts): theirs, on an organization server, the operator at its own computer included.
  ROUTES.push(createCredentialConfirmRoutes({ rememberPaidKey: confirmPaidKey }));
  ROUTES.push(createPersonSettingsRoutes({
    store: personSettings,
    principal: (auth) => personSettingsOwner(actorPrincipalId(auth)),
    removalRefusal: (principalId, removed) => {
      const busy = store.bots.find((bot) => bot.busy && recordedBotOwner(bot) === principalId && removed.includes(bot.browserProfile ?? ""));
      return busy ? `stop ${busy.name}'s turn before removing its browser profile` : null;
    },
    saved: (principalId, before, after) => {
      if ((before.features.shareBotFiles !== false) !== (after.features.shareBotFiles !== false)) broadcast({ kind: "config", ...configStatus() });
      const kept = new Set(after.browserProfiles.map((profile) => profile.id));
      const removed = before.browserProfiles.map((profile) => profile.id).filter((id) => !kept.has(id));
      if (!removed.length) return;
      for (const bot of store.bots) {
        if (recordedBotOwner(bot) === principalId && removed.includes(bot.browserProfile ?? "")) store.patchBot(bot.id, { browserProfile: undefined });
      }
      // The removed profiles' signed-in state goes with them.
      for (const id of removed) void forgetBrowserProfile(principalId, id);
    }
  }));
}

export function registerModelToolTestsGroup({
  ROUTES, createModelToolTests, personSettingsPrincipal, IDENTITY, sessionPrincipal, actorPrincipalId,
  personSettings, harnessCatalogFor, registry, orgDisabledModels, personHarnessDefaults, accountSwitch,
  withholdHostToolsFor, orgTurnAccess, botOneShotAccess, withDesktopModelPerson, desktopLocalModels,
  turnAccessByThread, createModelSwitchRoutes, personSettingsOwner, callerCan, personDisabledModels, saveConfig,
  cfg, applyModelSwitches, broadcast, configStatus, cleanFavoriteModels, harnessDefaultsOf, applyHarnessDefaults,
  modeModelsOf, summaryTasks, accountSwitchDefaultsOf, personLearnedRouting, contextDefaultsOf,
  createProviderAccountsRoutes, providerAccounts, syncPersonalProviders, engineLaunches, providerConfigs,
  reloadProviders, providerAccountOwner, providerCatalogDeps, createOrgCapabilityRoutes, orgCapabilitiesOwner,
  principals, ORG_CAPABILITIES_CALL, orgCapabilities, orgMemberActive, personConnections,
  historicalPluginMarketplacePolicy, DATA_DIR, createMeAvatarRoutes, personAvatarUrl,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createModelToolTests({
    owner: auth => personSettingsPrincipal(IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) : actorPrincipalId(auth)),
    settings: personSettings, organization: IDENTITY.kind === "perspicax",
    catalog: harnessCatalogFor, engine: id => registry.get(id), disabled: orgDisabledModels,
    defaults: personHarnessDefaults,
    account: (owner, threadId, driverKind, model, current, pool) => {
      const payer = IDENTITY.kind === "perspicax" ? owner : "server";
      return accountSwitch.choose({ payer, threadId, driverKind, model, current, pool, fresh: true })?.instanceId;
    },
    access: async (owner, thread, engine, model) => {
      withholdHostToolsFor(engine);
      const bot = { id: thread, ownerUserId: owner, modelSelection: { instanceId: engine.instanceId, model } };
      return IDENTITY.kind === "perspicax"
        ? orgTurnAccess(thread, bot, engine, { origin: "person", principalId: owner }, model)
        : (await botOneShotAccess(bot, engine)).access;
    },
    run: (owner, model, driver, work) => withDesktopModelPerson(owner, () => {
      if (IDENTITY.kind === "perspicax") desktopLocalModels.assertAvailable(owner, model, driver);
      return work();
    }),
    cleanup: thread => turnAccessByThread.delete(thread),
  }));

  // 2026-10-30 (lot 2): the person's own model switches (Settings > Models)
  ROUTES.push(createModelSwitchRoutes({
    org: () => orgDisabledModels(),
    owner: (auth) => {
      if (IDENTITY.kind === "perspicax") return personSettingsOwner(sessionPrincipal(auth));
      return callerCan(auth, "server.settings") ? "installation" : null;
    },
    mine: (owner) => (owner === "installation" ? personDisabledModels(null) : personDisabledModels(owner)),
    save: (owner, list) => {
      if (owner === "installation") {
        saveConfig({ disabledModels: list });
        cfg.disabledModels = list;
        applyModelSwitches();
        broadcast({ kind: "config", ...configStatus() });
      } else {
        personSettings.setDisabledModels(owner, list);
        applyModelSwitches(owner);
        // each stream gets its own person's list (configForPerson)
        broadcast({ kind: "config", ...configStatus() });
      }
    },
    // #2050: the person's starred models (model selector), no broadcast: the
    // stars are the selector's own, read when it opens.
    favorites: (owner) => (owner === "installation" ? cleanFavoriteModels(cfg.favoriteModels) : (personSettings.get(owner).favoriteModels ?? [])),
    saveFavorites: (owner, list) => {
      if (owner === "installation") {
        saveConfig({ favoriteModels: list });
        cfg.favoriteModels = list;
      } else {
        personSettings.setFavoriteModels(owner, list);
      }
    },
    // #4329 lot 5: what runs the person's bots, per provider
    harnessDefaults: {
      read: (owner) => harnessDefaultsOf(owner),
      refusal: (auth, provider, harness) => liveDeps.harnessChoice.defaultRefusal(auth, provider, harness),
      save: async (owner, map, auth) => {
        // a provider taken off: its bots that followed the default go back
        const cleared = Object.fromEntries(Object.entries(harnessDefaultsOf(owner)).filter(([provider]) => !(provider in map)));
        if (owner === "installation") {
          saveConfig({ harnessByProvider: map });
          cfg.harnessByProvider = map;
        } else {
          personSettings.setHarnessDefaults(owner, map);
        }
        await applyHarnessDefaults(owner, auth, cleared);
      },
    },
    // M-20261125-074: the person's own modes, read per turn
    modeModels: {
      read: (owner) => modeModelsOf(owner),
      save: (owner, value) => {
        if (owner === "installation") {
          saveConfig({ modeModels: value });
          cfg.modeModels = value;
        } else {
          personSettings.setModeModels(owner, value);
        }
      },
    },
    summaryModel: summaryTasks.route,
    // #5014: the person's account strategy per provider, read per turn
    accountSwitchDefaults: {
      read: (owner) => accountSwitchDefaultsOf(owner),
      save: (owner, map) => {
        if (owner === "installation") {
          saveConfig({ accountSwitchByProvider: map });
          cfg.accountSwitchByProvider = map;
        } else {
          personSettings.setAccountSwitchDefaults(owner, map);
        }
      },
    },
    learnedRouting: {
      read: (owner) => personLearnedRouting(owner === "installation" ? null : owner),
      save: (owner, on) => {
        if (owner === "installation") {
          saveConfig({ learnedRouting: on });
          cfg.learnedRouting = on;
        } else {
          personSettings.setLearnedRouting(owner, on);
        }
      },
    },
    // #4417: the person's default context size per provider, read per turn
    contextDefaults: {
      read: (owner) => contextDefaultsOf(owner),
      save: (owner, map) => {
        if (owner === "installation") {
          saveConfig({ contextByProvider: map });
          cfg.contextByProvider = map;
        } else {
          personSettings.setContextDefaults(owner, map);
        }
      },
    },
  }));
  ROUTES.push(createProviderAccountsRoutes({
    accounts: providerAccounts,
    listed: (view, owner) => syncPersonalProviders(owner, view),
    beforeChange: () => engineLaunches(providerConfigs()),
    changed: async (before, owner) => {
      if (!owner) await reloadProviders(before as Record<string, unknown>);
      await syncPersonalProviders(owner);
      broadcast({ kind: "config", ...configStatus() });
    },
    owner: (auth) => {
      if (IDENTITY.kind !== "perspicax") return undefined;
      return providerAccountOwner(sessionPrincipal(auth));
    },
    // #4329: one list by provider, read from the same engines GET /api/instances lists
    catalog: providerCatalogDeps,
  }));
  // Capabilities lot 4 (server/routes/org-capabilities.ts): the organization's
  // capabilities, owned by Perspicax on a linked server that serves them,
  // written with the link AND the acting admin's live sign-in; a person's own
  // switch for an offered one stays in their Me state.
  ROUTES.push(createOrgCapabilityRoutes({
    owner: () => orgCapabilitiesOwner(),
    person: (auth) => {
      if (IDENTITY.kind !== "perspicax" || auth.kind !== "session") return null;
      const principalId = auth.session.principalId?.trim().toLowerCase();
      const person = principalId ? principals.byId(principalId) : undefined;
      if (!person?.subject || person.subject.iss !== IDENTITY.issuer || person.disabledAt !== undefined) return null;
      return { principalId: person.id };
    },
    subjectToken: async (principalId) => {
      const person = principals.byId(principalId);
      if (!liveDeps.idpSessions || !person?.subject) return null;
      const outcome = await liveDeps.idpSessions.subjectToken({ iss: person.subject.iss, sub: person.subject.sub });
      return outcome.ok ? outcome.token : null;
    },
    call: (method, path, body, subjectToken) => liveDeps.perspicaxDirectory
      ? liveDeps.perspicaxDirectory.linkJson(method, path, body, { ...ORG_CAPABILITIES_CALL, subjectToken })
      : Promise.resolve({ ok: false as const, error: "link" as const }),
    refreshed: () => { liveDeps.directoryRefresh.request(); },
    views: () => orgCapabilities.views(),
    isMember: (principalId) => orgMemberActive(principalId),
    activeFor: (view, principalId) => orgCapabilities.activeFor(view, principalId),
    setChoice: (principalId, id, enabled) => {
      personConnections.setOrgCapability(principalId, id, enabled);
      broadcast({ kind: "config", ...configStatus() });
    },
    folderOf: (principalId, id) => orgCapabilities.mountsFor(principalId).find((mount) => mount.view.id === id)?.dir ?? null,
    policy: () => liveDeps.perspicaxDirectory?.capabilityMarketplacePolicy(),
    historical: () => historicalPluginMarketplacePolicy(),
    dataDir: DATA_DIR
  }));
  // The signed-in person's own photo (server/routes/me-avatar.ts): written to
  // Perspicax with their own sign-in token, then shown everywhere at once.
  ROUTES.push(createMeAvatarRoutes({
    organization: () => IDENTITY.kind === "perspicax" && liveDeps.perspicaxDirectory !== null,
    person: (auth) => {
      if (IDENTITY.kind !== "perspicax" || auth.kind !== "session") return null;
      const principalId = auth.session.principalId?.trim().toLowerCase();
      const person = principalId ? principals.byId(principalId) : undefined;
      if (!person?.subject || person.subject.iss !== IDENTITY.issuer || person.disabledAt !== undefined) return null;
      return { principalId: person.id, sub: person.subject.sub };
    },
    subjectToken: async (principalId) => {
      const person = principals.byId(principalId);
      if (!liveDeps.idpSessions || !person?.subject) return { ok: false, error: "no_session" };
      const outcome = await liveDeps.idpSessions.subjectToken({ iss: person.subject.iss, sub: person.subject.sub });
      return outcome.ok ? { ok: true, token: outcome.token } : { ok: false, error: outcome.error };
    },
    write: (token, image) => liveDeps.perspicaxDirectory
      ? liveDeps.perspicaxDirectory.writeOwnAvatar(token, image)
      : Promise.resolve({ ok: false as const, error: "link" as const }),
    applied: ({ principalId, sub, avatar }) => {
      liveDeps.perspicaxDirectory?.forgetAvatar(sub);
      const person = principals.setAvatar(principalId, avatar);
      const avatarUrl = personAvatarUrl(person) ?? null;
      broadcast({ kind: "person.avatar", principalId, avatarUrl });
      // Perspicax also asks for it after the audit row; coalesced either way.
      liveDeps.directoryRefresh.request();
      return avatarUrl;
    }
  }));
}
