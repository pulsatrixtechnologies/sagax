// @ts-nocheck

export function registerTemporaryAgentRoutes({ ROUTES, createTemporaryAgentRoutes, store, actorPrincipalId, orgAdminCaller, temporaryAudit }: Record<string, any>) {
  /** Archive what has been idle past its expiry; delete what has been archived
   * past its retention. Runs every few minutes and once at start. */
  ROUTES.push(createTemporaryAgentRoutes({
    temporary: (botId) => store.bot(botId)?.temporary,
    personId: (auth) => actorPrincipalId(auth).trim().toLowerCase(),
    orgAdmin: orgAdminCaller,
    save: (botId, next) => { store.setBotTemporary(botId, next); },
    audit: (botId, pinned, principalId) => {
      const bot = store.bot(botId);
      if (bot) temporaryAudit(pinned ? "agents.temporary.pinned" : "agents.temporary.unpinned", bot, {}, { principalId });
    }
  }));
}

export function registerToolGrantRoutesGroup({
  ROUTES, createToolGrantRoutes, toolGrants, store, appendAdminAction, DATA_DIR, adminActorFor,
  createMyToolGrantRoutes, inboxViewer, approvalCallerUserId, createBotRuntimeSettingsRoutes, cfg,
  callerBotsReadOnly, memberOwnsBot, IDENTITY, callerCan, checkedModelSelection, effectiveBotOwner, registry,
  policyModelRefusal, broadcast, wireBot, drainQueuedSends, defaultTurnPayerFor, createGroupBotPayerRoutes,
  publicGroupState,
}: Record<string, any>) {
  // B3a: the settings page reviews, grants and revokes them (admin only).
  ROUTES.push(createToolGrantRoutes({
    grants: toolGrants,
    botExists: (id) => Boolean(store.bot(id)),
    audit: (action, auth, req, detail) => appendAdminAction(DATA_DIR, {
      category: "rights", action,
      ...(detail.subject && (detail.subject as { kind: string }).kind === "bot" ? { target: { kind: "bot", id: (detail.subject as { id: string }).id } } : {}),
      after: detail, actor: adminActorFor(auth, req)
    })
  }));
  // 2026-10-26: a person's own tool access (the guard's "speaker" grants),
  // theirs to manage without an admin within their own environment
  // (server/routes/my-tool-grants.ts).
  ROUTES.push(createMyToolGrantRoutes({
    person: (auth) => inboxViewer(auth)?.principalId ?? null,
    // #3151/#3196: a bot acting as its person reads that person's grants; it
    // still never writes them. Every act copy counts: a live session's "Bot
    // act" copy, a routine's one-request "Routine act" session while its owner
    // is signed out (performBotActRoute, actAs), and this computer's owner on
    // a personal server, where a routine acts through loopback.
    reader: (auth) => {
      if (auth.kind === "session" && auth.session.ephemeral) return auth.session.principalId?.trim() || null;
      if (auth.kind === "loopback") return approvalCallerUserId(auth) || null;
      return inboxViewer(auth)?.principalId ?? null;
    },
    isAdmin: (auth) => auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin"),
    grants: toolGrants,
    audit: (action, auth, req, detail) => appendAdminAction(DATA_DIR, {
      category: "rights", action,
      target: { kind: "person", id: (detail.subject as { id: string }).id },
      after: detail, actor: adminActorFor(auth, req)
    })
  }));
  // A bot's own parallel conversations, automatic recovery and tool access
  // (server/routes/bot-runtime-settings.ts 2026-10-15): the bot's owner
  // (with bots.behaviour / bots.tools on an organization server) or an admin.
  ROUTES.push(createBotRuntimeSettingsRoutes({
    bot: (id) => store.bot(id),
    global: () => cfg,
    mayManage: (auth, target, area) => {
      const record = store.bot(target.id);
      if (!record) return false;
      if (auth.kind === "loopback") return auth.trust !== "service";
      if (auth.scopes.includes("admin")) return true;
      if (callerBotsReadOnly(auth) || !memberOwnsBot(auth, record)) return false;
      return IDENTITY.kind === "perspicax" && callerCan(auth, area === "tools" ? "bots.tools" : "bots.behaviour");
    },
    isAdmin: (auth) => auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin"),
    checkBackup: (selection, bot) => {
      // #4435: the bot's owner may back it up with their own added account
      const owner = store.bot(bot.id);
      const checked = checkedModelSelection(selection, undefined, true, owner ? effectiveBotOwner(owner) : undefined);
      if (!checked.ok) return { ok: false, status: checked.status, error: checked.error };
      const target = registry.get(checked.selection.instanceId);
      if (!target?.enabled) return { ok: false, status: 400, error: "Enable the backup engine before selecting it for recovery." };
      const refusal = policyModelRefusal(target);
      if (refusal) return { ok: false, status: 403, error: refusal, code: "managed_policy" };
      return { ok: true, selection: checked.selection };
    },
    save: (botId, patch) => {
      const updated = store.patchBot(botId, patch);
      if (updated) broadcast({ kind: "bot", bot: wireBot(updated) });
      // A higher limit lets waiting work start, as a Settings change used to.
      if (updated && (patch.maxConcurrentThreads !== undefined || patch.maxParallelPerPerson !== undefined)) {
        // hand-offs and parked roots are the runtime's: its tick admits them
        drainQueuedSends();
      }
      return updated;
    },
    turnPayerDefault: (target) => {
      const record = store.bot(target.id);
      return record ? defaultTurnPayerFor(record) : "speaker";
    },
    grants: toolGrants,
    audit: (action, auth, req, detail) => appendAdminAction(DATA_DIR, action === "bot.runtime_settings"
      ? {
        category: "bot", action,
        target: { kind: "bot", ...(detail.bot as { id: string; name?: string }) },
        changed: detail.changed as string[], before: detail.before as Record<string, unknown>, after: detail.after as Record<string, unknown>,
        actor: adminActorFor(auth, req)
      }
      : {
        category: "rights", action,
        target: { kind: "bot", id: (detail.subject as { id: string }).id },
        after: detail, actor: adminActorFor(auth, req)
      })
  }));
  // #1137: a group's override of who pays for one of its bots (server/routes/group-bot-payer.ts).
  ROUTES.push(createGroupBotPayerRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    group: (id) => store.group(id),
    bot: (id) => store.bot(id),
    mayChoose: (auth, botId) => {
      const record = store.bot(botId);
      if (!record) return false;
      if (auth.kind === "loopback") return auth.trust !== "service";
      if (auth.scopes.includes("admin")) return true;
      return !callerBotsReadOnly(auth) && memberOwnsBot(auth, record);
    },
    save: (groupId, botPayers) => {
      const updated = store.patchGroup(groupId, { botPayers });
      if (!updated) return null;
      const wire = publicGroupState(updated);
      broadcast({ kind: "group", group: wire });
      return wire;
    },
    audit: (auth, req, detail) => appendAdminAction(DATA_DIR, {
      category: "bot", action: "bot.turn_payer",
      target: { kind: "bot", ...detail.bot },
      changed: [`groups.${detail.group.id}.turnPayer`],
      before: { turnPayer: detail.before }, after: { turnPayer: detail.after, ...(detail.group.name ? { group: detail.group.name } : {}) },
      actor: adminActorFor(auth, req)
    })
  }));
}

export function registerRemoteSessionRoutesGroup({
  ROUTES, createRemoteSessionRoutes, remoteSessions, terminalPrincipalId, unattendedHosts, reopenHost,
  remoteBotHosts, store, createRemoteControlRoutes, sessions, isPrincipalId, principals, personDisplayName,
  desktopViewer, createRemoteSessionFileRoutes, createRemoteSessionsAdminRoutes, remoteSessionsAdmin,
  orgAdminCaller, remoteHostAccess, remoteHostSharing, IDENTITY, effectiveBotOwner, orgTeams,
  createRemoteBotHostsRoutes, createHostComputersRoutes, hostComputers, hostComputerStore,
  createRemoteHostsRoutes, remoteHostTeams, sectionChannels, orgVisibleSections, orgSectionNames,
  localPrincipalId, resourceUsage,
}: Record<string, any>) {
  ROUTES.push(createRemoteSessionRoutes({
    sessions: remoteSessions,
    principalId: terminalPrincipalId,
    resumeStatus: unattendedHosts.resumeStatus,
    renew: async (principalId, botId, options) => {
      if (options.hostId) {
        const opened = await reopenHost(unattendedHosts, remoteBotHosts, principalId, botId, options.hostId, options);
        return opened.ok ? { session: opened.session, botId: opened.botId } : null;
      }
      const threadId = store.bot(botId)?.threadId;
      return threadId ? unattendedHosts.invite(principalId, { botId, threadId }, options) : null;
    },
  }));
  // Live control (stage 2): a WebSocket per session, screen frames out and
  // validated input in, open only to the person who owns the session.
  ROUTES.push(createRemoteControlRoutes({
    principalId: terminalPrincipalId,
    live: (auth) => auth.kind === "loopback" || (auth.kind === "session" && sessions.isLive(auth.session.id)),
    openControl: (input) => {
      // The notice on the end user's screen names who is in control. The request
      // is passed as-is: the service sets input.onDrop to count dropped frames.
      const person = isPrincipalId(input.principalId) ? principals.byId(input.principalId) : undefined;
      const org = process.env.SAGAX_ORG_NAME?.trim() || "Pulsatrix";
      input.technician = [personDisplayName(person) || "", org].filter(Boolean).join(", ").slice(0, 80);
      return remoteSessions.openControl(input);
    },
    upgrade: (req) => desktopViewer.upgradeOf(req)
  }));
  ROUTES.push(createRemoteSessionFileRoutes({ sessions: remoteSessions, principalId: terminalPrincipalId }));
  ROUTES.push(createRemoteSessionsAdminRoutes({
    admin: remoteSessionsAdmin,
    hosts: unattendedHosts,
    principalId: terminalPrincipalId,
    orgAdmin: orgAdminCaller,
    hostAccess: (principalId) => remoteHostAccess.forPrincipal(principalId),
    // Bot scope and sharing (#2957). Solo: every bot is the person's.
    hostSharing: {
      botScopes: (principalId) => remoteHostSharing.botScopes(principalId),
      setBotScope: (principalId, hostId, botIds) => remoteHostSharing.setBotScope(principalId, hostId, botIds),
      ownsBot: (principalId, botId) => {
        const bot = store.bot(botId);
        if (!bot || bot.temporary) return false;
        if (IDENTITY.kind !== "perspicax") return true;
        return effectiveBotOwner(bot).trim().toLowerCase() === principalId.trim().toLowerCase();
      },
      sharesByOwner: (principalId) => remoteHostSharing.sharesByOwner(principalId),
      share: (principalId, hostId, target) => remoteHostSharing.share(principalId, hostId, target),
      unshare: (principalId, hostId, target) => remoteHostSharing.unshare(principalId, hostId, target),
      forget: (principalId, hostId) => remoteHostSharing.forget(principalId, hostId),
      targetName: (target) => {
        if (target.kind === "team") return orgTeams.name(target.id) ?? (principals.membersOfTeam(target.id).length ? target.id : null);
        const person = principals.byId(target.id);
        return person ? personDisplayName(person) || target.id : null;
      },
    },
  }));
  ROUTES.push(createRemoteBotHostsRoutes({ hosts: remoteBotHosts, principalId: terminalPrincipalId }));
  ROUTES.push(createHostComputersRoutes({
    router: hostComputers,
    store: hostComputerStore,
    principalId: terminalPrincipalId,
    // Solo: every bot is the person's. Organization: their own bots only.
    ownsBot: (principalId, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      if (IDENTITY.kind !== "perspicax") return true;
      return effectiveBotOwner(bot).trim().toLowerCase() === principalId.trim().toLowerCase();
    }
  }));
  ROUTES.push(createRemoteHostsRoutes({
    principalId: terminalPrincipalId,
    available: (principalId) => remoteBotHosts.available(principalId),
    installCode: (principalId, options) => unattendedHosts.installCode({ principalId }, options),
    teams: remoteHostTeams,
    access: remoteHostAccess,
    sectionsFor: (auth) => (sectionChannels
      ? orgVisibleSections(orgSectionNames(), auth.kind === "session" ? auth.session.principalId?.trim() || undefined : localPrincipalId())
      : store.sections),
    resolveSectionId: (section, auth) => {
      if (!sectionChannels) return undefined;
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      return sectionChannels.byNameForOwner(section, owner)?.id;
    }
  }));
  ROUTES.push(resourceUsage.route);
}

export function registerDataRoutesGroup({
  ROUTES, createDataRoutes, store, dataEngine, dataSheets, compileChart, validateVegaLite, chartRenderer,
  dataExportRoots, dataScopeForViewer, createLiveRoutes, liveCallsEnabled, liveCalls, connectorThread,
  liveSettingsFor, cfg, approvalCallerUserId, saveConfig, loadConfig, broadcast, configStatus,
  createTeamMapRoutes, visibleTo, viewerFor, delegationWatch, coordinator,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createDataRoutes({
    bot: (id) => store.bot(id),
    engine: dataEngine,
    sheets: dataSheets,
    compileChart, validateVegaLite, renderer: chartRenderer,
    exportRoots: dataExportRoots,
    scope: dataScopeForViewer
  }));
  ROUTES.push(createLiveRoutes({
    enabled: () => liveCallsEnabled(),
    calls: liveCalls,
    resolveTarget: (botId, threadId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const target = threadId ?? bot.threadId;
      if (store.botByThread(target)?.id !== bot.id || !connectorThread(bot.id, target)) return null;
      return { botId: bot.id, botName: bot.name, threadId: target };
    },
    settings: () => liveSettingsFor(cfg),
    // #5147: matched against a call's audience, as a stream's approvalUserId is
    person: (auth) => approvalCallerUserId(auth),
    // Non-secret settings only, written the way PUT /api/config writes a
    // section: saveConfig merges into `live`, so the key stays where it is.
    saveSettings: async (patch) => {
      if (liveDeps.providerConfigBusy) throw Object.assign(new Error("Settings are already being updated. Try again in a moment."), { status: 409 });
      saveConfig({ live: patch });
      Object.assign(cfg, loadConfig());
      broadcast({ kind: "config", ...configStatus() });
      return liveSettingsFor(cfg);
    }
  }));
  // #1388 P5: config write pipeline (early refusals live in config-http.ts).

  // #1388 wave 0b: empty ROUTES anchors in original handleRequest order (first
  // path of each public slice). Each worker replaces only its own line with
  // ROUTES.push(createXRoutes({...})).
  // ROUTES-ANCHOR:testing-routes
  // ROUTES-ANCHOR:team-map
  ROUTES.push(createTeamMapRoutes({
    bots: () => store.bots,
    groups: () => store.groups,
    messagesFor: (threadId) => store.messagesFor(threadId),
    group: (id) => store.group(id),
    visibleFor: (auth) => visibleTo(viewerFor(auth)),
    delegationWatchEntries: () => delegationWatch.entries(),
    liveHandoffEdges: () => coordinator.liveEdges(),
    handoffCounts: (since) => coordinator.handoffCounts(since)
  }));
}

export function registerTeamLibraryRoutesGroup({
  ROUTES, createTeamLibraryRoutes, createSidebarSectionsRoutes, store, sectionChannels, orgVisibleSections,
  orgSectionNames, localPrincipalId, effectiveBotOwner, orgAudit, orgAuditActor, assertTeamComputerChangeIdle,
  teamComputers, remoteHostTeams, wireBot, renamePublishedTeam, createTeamMemoryHttpRoutes, teamMemory,
  teamMemoryKeyForAuth, teamMemoryPersonScoped, IDENTITY, memoryPrincipal, memoryNotesClient, memoryReadPath,
  settleTeamMemoryCards, createSectionContextRoutes, sectionKey, teamStorageKeyForAuth, readSectionContext,
  writeSectionContext, createTeamDefaultsRoutes, readTeamDefaults, writeTeamDefaults, createTeamComputersRoutes,
  teamComputersPayload, botHasActiveTurn, botComputerControlSnapshot, computerControl, sessions,
  computerProviderConfigTransitions, providerTransitionMessage, boatLifecycleBusyBots,
  claimTeamComputerLifecycle, claimBotComputerLifecycle, teamComputerInUse, boat, cfg,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createTeamLibraryRoutes());
  ROUTES.push(createSidebarSectionsRoutes({
    sections: () => store.sections,
    // #2045: on an organization server each person sees only their own teams.
    sectionsFor: (auth) => (sectionChannels ? orgVisibleSections(orgSectionNames(), auth.kind === "session" ? auth.session.principalId?.trim() || undefined : localPrincipalId()) : store.sections),
    mayFile: (auth, bot) => !sectionChannels || auth.kind !== "session" || effectiveBotOwner(bot).trim().toLowerCase() === (auth.session.principalId ?? "").trim().toLowerCase(),
    onSectionCreated: (section, auth) => {
      if (!sectionChannels) return;
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      const existed = sectionChannels.byNameForOwner(section, owner);
      const record = sectionChannels.ensure(section, owner);
      // #2045 isolation: the creator stays on record, the evidence of ownership.
      if (!existed) orgAudit({ category: "section", action: "section.create", target: { kind: "section", id: record.id, name: record.name }, actor: orgAuditActor(auth) });
    },
    sectionIdFor: (section, auth) => {
      if (!sectionChannels) return undefined;
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      return sectionChannels.byNameForOwner(section, owner)?.id;
    },
    bot: (id) => store.bot(id) ?? undefined, botCount: () => store.bots.length,
    assertTeamComputerChangeIdle,
    teamComputerForSection: (section, auth) => {
      if (!sectionChannels || !auth) return teamComputers.forSection(section);
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      const id = sectionChannels.byNameForOwner(section, owner)?.id;
      return teamComputers.forSection(section, id);
    },
    deleteSection: (section, auth) => {
      if (sectionChannels) {
        const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
        const id = sectionChannels.byNameForOwner(section, owner)?.id;
        return store.deleteSectionForOwner(section, owner, id) ?? null;
      }
      return store.deleteSection(section) ?? null;
    },
    renameSection: (section, nextName, auth) => {
      if (sectionChannels) {
        const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
        const id = sectionChannels.byNameForOwner(section, owner)?.id;
        const failed = store.renameSectionForOwner(section, nextName, owner, teamComputers, id);
        if (!failed) remoteHostTeams.renameSection(section, nextName.trim());
        return failed ?? null;
      }
      const failed = store.renameSection(section, nextName, teamComputers);
      if (!failed) remoteHostTeams.renameSection(section, nextName.trim());
      return failed ?? null;
    },
    updateTeamMembers: (section, addBotIds, removeBotIds, sectionId) => store.updateTeamMembers(section, [...addBotIds], [...removeBotIds], sectionId),
    setBotsSection: (botIds, name, sectionId) => store.setBotsSection([...botIds], name, sectionId),
    wireBot,
    onSectionRemoved: (section, auth) => {
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      sectionChannels?.removeByName(section, owner);
    },
    onSectionRenamed: (from, to, auth) => {
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      const id = sectionChannels?.byNameForOwner(from, owner)?.id
        ?? sectionChannels?.byNameForOwner(to, owner)?.id;
      sectionChannels?.rename(from, to, owner);
      if (id) {
        try { renamePublishedTeam(from, to, id); }
        catch (error) {
          console.warn(`[teams] Could not move the shared-package record for this team: ${(error as Error).message}`);
        }
      }
    },
  }));
  ROUTES.push(createTeamMemoryHttpRoutes({
    list: (section) => teamMemory.list(section),
    propose: (section, entry, meta) => teamMemory.propose(section, entry, meta),
    resolve: (section, entryId, decision) => teamMemory.resolve(section, entryId, decision),
    remove: (section, entryId) => teamMemory.remove(section, entryId),
    update: (section, entryId, patch) => teamMemory.update(section, entryId, patch),
    storageKey: (auth, section) => teamMemoryKeyForAuth(auth, section),
    // #4460: a person's own memory is theirs to manage, no admin
    mayUse: (auth) => teamMemoryPersonScoped() || auth.kind === "loopback" || auth.scopes.includes("admin"),
    // #4460: a person moves an entry of their own memory to a tier of the
    // organization console (a team of theirs), as themselves
    ...(IDENTITY.kind === "perspicax" ? {
      publish: (auth: RequestAuth, note: Parameters<NonNullable<Parameters<typeof createTeamMemoryHttpRoutes>[0]["publish"]>>[1]) => {
        const who = IDENTITY.kind === "perspicax" ? memoryPrincipal(auth, IDENTITY.issuer) : null;
        if (!who) return Promise.resolve({ ok: false as const, error: "unauthorized" as const });
        return memoryNotesClient.call(who.principalId, "POST", memoryReadPath("/entry"), note);
      },
    } : {}),
    settleCards: settleTeamMemoryCards
  }));
  ROUTES.push(createSectionContextRoutes({
    sections: () => store.sections,
    bots: () => store.bots,
    groups: () => store.groups,
    sectionKey,
    storageKey: (auth, section) => teamStorageKeyForAuth(auth, section),
    read: readSectionContext,
    write: writeSectionContext
  }));
  ROUTES.push(createTeamDefaultsRoutes({
    sections: () => store.sections,
    bots: () => store.bots,
    groups: () => store.groups,
    sectionKey,
    storageKey: (auth, section) => teamStorageKeyForAuth(auth, section),
    sectionsFor: sectionChannels
      ? (auth) => orgVisibleSections(orgSectionNames(), auth.kind === "session" ? auth.session.principalId?.trim() || undefined : localPrincipalId())
      : undefined,
    read: readTeamDefaults,
    write: writeTeamDefaults
  }));
  ROUTES.push(createTeamComputersRoutes({
    listPayload: teamComputersPayload,
    get: (id) => teamComputers.get(id),
    create: (name, requestId) => teamComputers.create(name, requestId),
    assign: (id, section, sectionId) => teamComputers.assign(id, section, sectionId),
    resolveSectionId: (section, auth) => {
      if (!sectionChannels || section === null || section === "") return undefined;
      const owner = auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
      return sectionChannels.byNameForOwner(section, owner)?.id;
    },
    setProblem: (id, problem) => teamComputers.setProblem(id, problem),
    sections: () => store.sections,
    // #2045: assignment and the inventory list use this caller's teams only.
    sectionsFor: (auth) => (sectionChannels
      ? orgVisibleSections(orgSectionNames(), auth.kind === "session" ? auth.session.principalId?.trim() || undefined : localPrincipalId())
      : store.sections),
    sectionIdsFor: (auth) => {
      if (!sectionChannels) return [];
      const owner = (auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId()).trim().toLowerCase();
      return sectionChannels.list().filter((record) => record.ownerPrincipalId.trim().toLowerCase() === owner).map((record) => record.id);
    },
    sectionKey,
    bots: () => store.bots,
    botHasActiveTurn,
    activeRunForBot: (botId) => liveDeps.routines?.activeRunForBot(botId),
    botComputerControlSnapshot,
    computerControl,
    sessionsIsLive: (sessionId) => sessions.isLive(sessionId),
    boxProviderBusy: () => computerProviderConfigTransitions.has("box"),
    providerTransitionMessage: () => providerTransitionMessage("box"),
    boatLifecycleBusy: (ownerKey) => boatLifecycleBusyBots.has(ownerKey),
    claimLifecycle: claimTeamComputerLifecycle,
    claimBotLifecycle: (ownerKey) => claimBotComputerLifecycle(ownerKey),
    teamComputerInUse,
    boatConfigured: () => boat.boatConfigured(cfg),
    findBoat: (ownerKey) => boat.findBoat(cfg, ownerKey),
    provisionBoat: (ownerKey, name) => boat.provisionBoat(cfg, ownerKey, name),
    sleepBoat: (ownerKey) => boat.sleepBoat(cfg, ownerKey),
    joinReadyBoat: (ownerKey) => boat.joinReadyBoat(cfg, ownerKey)
  }));
}

export function registerRoutinesHttpRoutesGroup({
  ROUTES, createRoutinesHttpRoutes, sharedRoutines, routineFullReport, normalizeRoutineBody, idleThreads,
  routineBotId, routineInFlightRun, visibleTo, viewerFor, channelFilterViewerId, routineScopeCaller,
  routineScopeDeps, routineWallClockZone, routineNeedsRun, NEEDS_RUN, routineCreateRefused, hiddenRoutineTarget,
  routineResultsRefusalFor, routineRunAsChoice, actorKey, CLOUD_NOBODY_KEY, withRoutineWriter, routineActor,
  withheldNotice, languageOfPerson, isTriggerSchedule, bindOwnedTrigger, auditRoutineRunAs, routineOnWire,
  mayRunRoutineNow, routineRunReceiptFacts, auditRoutineRunNow, routineVisible, routineSeenBy, runAsChooserFor,
  runAsPeople, store, effectiveBotOwner, principalMayRunRoutine, principals, patchRoutineAs, deleteRoutineAs,
  mayCancelRoutineRun, auditRoutineRunsCleared, routineWirePlace, getLeafHost, effectiveRunAs,
  createCalendarCallsRoutes, roomAudienceConflict, ensureCalendarCallRoom, publicGroupState, projectMessages,
  viewerForApproval, createWebhooksRoutes, webhooks, IDENTITY, channelViewerId, webhookSeenBy, orgAdminCaller,
  webhookIngressStatus, graphConnectorOptions, graphTokens, webhookDelegateRefusal, webhookExecTargetAdminOnly,
  adminOrDelegate, savePollerCredentials, isBotActSession,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // ROUTES-ANCHOR:routines-http
  ROUTES.push(createRoutinesHttpRoutes({
    shares: sharedRoutines,
    listRoutines: () => liveDeps.routines!.listRoutines(),
    // Serialize immediately; skip the cloneRun pass listRuns() does for mutable callers.
    listRuns: (from, to) => [...liveDeps.routines!.listRunsRaw(from, to)] as ReturnType<NonNullable<typeof routines>["listRuns"]>,
    listFolders: () => liveDeps.routines!.listFolders(),
    listOutcomes: () => liveDeps.routines!.listOutcomes(),
    fullReport: (run) => routineFullReport(run),
    normalizeBody: normalizeRoutineBody,
    create: (body, request, opts) => liveDeps.routines!.create(body as never, request, opts as never),
    wakeHold: () => liveDeps.routines!.wakeHold(),
    runNow: (id, request, startedBy) => liveDeps.routines!.runNow(id, request, startedBy),
    check: (routine) => liveDeps.routines!.checkReadiness(routine),
    runStanding: (runId) => liveDeps.routines!.runStanding(runId),
    markAllSeen: (allow) => liveDeps.routines!.markAllSeen(allow),
    clearRuns: (allow) => liveDeps.routines!.clearRuns(allow),
    cancelRun: async (id) => {
      // #3300: a run whose setup never returns leaves its conversation free
      const run = liveDeps.routines!.listRunsRaw().find((one) => one.id === id);
      const free = run?.threadId && run.target !== "room-goal" ? idleThreads.stopping(run.botId, run.threadId) : () => {};
      const cancelled = await liveDeps.routines!.cancelRun(id);
      free();
      return cancelled;
    },
    markSeen: (id) => liveDeps.routines!.markSeen(id),
    routineBotId,
    inFlightRun: (routineId) => routineInFlightRun(routineId),
    visible: (auth, path) => visibleTo(viewerFor(auth, path)),
    viewerId: (auth) => channelFilterViewerId(auth),
    scopeCaller: (auth, viewerId) => routineScopeCaller(auth, viewerId),
    scopeDeps: (auth, visible, viewerId) => routineScopeDeps(auth, visible as VisibleSet, viewerId),
    scheduleTimeZone: routineWallClockZone,
    needsRun: (auth, botId) => routineNeedsRun(auth, botId),
    needsRunBody: NEEDS_RUN,
    createRefused: (auth, botId) => routineCreateRefused(auth, botId),
    hiddenTarget: (body, visible) => hiddenRoutineTarget(body, visible as VisibleSet),
    resultsRefusal: (auth, body) => routineResultsRefusalFor(auth, body),
    runAsChoice: (auth, body) => routineRunAsChoice(auth, body),
    actorKey: (auth) => actorKey(auth),
    nobodyKey: () => CLOUD_NOBODY_KEY,
    withWriter: (writer, work) => withRoutineWriter(writer, work),
    routineActor: (auth) => routineActor(auth), withheldNotice: (auth, id) => withheldNotice(liveDeps.routines!, id, languageOfPerson(routineActor(auth)?.actorPrincipalId)), adoption: { view: (id, owner) => liveDeps.routines!.adoptionView(id, owner), adopt: (id, owner, seen) => liveDeps.routines!.adopt(id, owner, seen) },
    isTriggerSchedule: (schedule) => isTriggerSchedule(schedule as Parameters<typeof isTriggerSchedule>[0]),
    bindOwnedTrigger: (routine) => bindOwnedTrigger(routine),
    auditRunAs: (auth, routine, before) => auditRoutineRunAs(auth, routine, before),
    onWire: (routine) => routineOnWire(routine),
    mayRunNow: (auth, routine) => mayRunRoutineNow(auth, routine),
    receiptFacts: (routine, run) => routineRunReceiptFacts(routine, run),
    auditRunNow: (auth, routine, run) => auditRoutineRunNow(auth, routine, run),
    routineVisible: (routine, visible) => routineVisible(routine, visible as VisibleSet),
    routineSeenBy: (routine, viewerId) => routineSeenBy(routine, viewerId),
    runAsChooser: (auth) => runAsChooserFor(auth),
    runAsPeople: () => runAsPeople(),
    bot: (id) => store.bot(id),
    botOwner: (bot) => effectiveBotOwner(bot),
    principalMayRun: (principalId, run) => principalMayRunRoutine(principalId, run),
    consentActive: (principalId) => liveDeps.routineConsents?.status(principalId).state === "active",
    principalName: (principalId) => {
      const person = principals.byId(principalId);
      return person ? { name: person.name, login: person.login } : null;
    },
    patchAs: (auth, req, id, body) => patchRoutineAs(auth, req, id, body),
    deleteAs: (auth, id) => deleteRoutineAs(auth, id),
    mayCancel: (auth, run, routine) => mayCancelRoutineRun(auth, run, routine),
    auditCleared: (auth, count) => auditRoutineRunsCleared(auth, count),
    runPlace: (routine) => routineWirePlace(getLeafHost(), routine), // #7933: the place a routine's pages read
    effectiveRunAs: (routine) => effectiveRunAs(routine)
  }));
  ROUTES.push(createCalendarCallsRoutes({
    list: () => liveDeps.calendarCalls!.list(),
    get: (id) => liveDeps.calendarCalls!.get(id),
    create: (body) => liveDeps.calendarCalls!.create(body as never),
    update: (id, body) => liveDeps.calendarCalls!.update(id, body as never),
    remove: (id) => liveDeps.calendarCalls!.remove(id),
    viewerEverything: (auth, path) => viewerFor(auth, path).kind === "all",
    botVisible: (auth, botId) => visibleTo(viewerFor(auth)).bot(botId),
    needsRun: (auth, botId) => routineNeedsRun(auth, botId),
    roomAudienceConflict: (botIds) => roomAudienceConflict(botIds),
    ensureRoom: (call) => ensureCalendarCallRoom(call),
    publicGroup: (group) => publicGroupState(group as GroupRecord),
    projectMessages: (threadId, messages, viewer) => projectMessages(threadId, messages as never[], viewer as never),
    approvalViewer: (auth) => viewerForApproval(auth),
    messagesFor: (threadId) => store.messagesFor(threadId)
  }));
  ROUTES.push(createWebhooksRoutes({
    list: () => webhooks.list(),
    listAttempts: () => webhooks.listAttempts(),
    create: (input) => webhooks.create(input as never),
    update: (id, input) => webhooks.update(id, input as never),
    remove: (id) => webhooks.remove(id),
    revealPendingToken: (id) => webhooks.revealPendingToken(id),
    test: (id, body) => webhooks.test(id, body as never),
    rotatePending: (id) => webhooks.rotatePending(id),
    rotateSecret: (id) => webhooks.rotateSecret(id),
    isPerspicax: () => IDENTITY.kind === "perspicax",
    channelViewerId: (auth) => channelViewerId(auth),
    botVisible: (auth, botId) => visibleTo(viewerFor(auth)).bot(botId),
    webhookSeenBy: (botId, viewerId) => webhookSeenBy(botId, viewerId),
    everything: (auth) => visibleTo(viewerFor(auth)).everything,
    orgAdmin: (auth) => orgAdminCaller(auth),
    ingressStatus: () => webhookIngressStatus(),
    graphConnectorOptions: () => graphConnectorOptions(graphTokens),
    delegateRefusal: (auth, webhookIds, body) => webhookDelegateRefusal(auth, webhookIds, body),
    execTargetAdminOnly: (runOn) => webhookExecTargetAdminOnly(runOn),
    adminOrDelegate: (auth) => adminOrDelegate(auth, "server.settings"),
    savePollerCredentials: (id, credentials) => savePollerCredentials(id, credentials),
    isBotAct: (auth) => auth.kind === "session" && isBotActSession(auth.session)
  }));
}

export function registerFeedbackRoutesGroup({
  ROUTES, createFeedbackRoutes, DATA_DIR, feedbackService, actorPrincipalId, createBotsMessagesRoutes,
  codeChangeScope, codeChangePrincipal, botmailConfined, acceptDirectSend, waitingCardSkip,
  proactiveIntroQuestion, serverApprovalWords, languageOfRequest, cardTurnSettled, originApprovals, approvalBus,
  ADMIN_APPROVAL_REQUIRED, CONFIDENTIAL_CARD_DELEGATED, DESKTOP_MANAGED, DUPLEX_JOIN_RUNNING_TURN,
  HOSTED_WORKSPACE, IDENTITY, achievementCallStarts, activeGroupTurnForBot, adminApprovalCheck, answerRequest,
  answeringCardAs, appendSoloGoalRow, approvalAnswerRefusal, autoRoutableThread, botAtThreadCapacity,
  botForThread, browserIntegration, browserLive, busyClassifyEngine, cancelDirectTurnDispatch,
  cancelGroupTurnOperations, cardAnswerRefusal, cfg, clearUnattended, closeCutToolRows, closeOpenApprovals,
  cloudOwnerSession, commandRememberRefusal, computerSelectionTurns, confirmStop, currentBrowserSession,
  delegatedRequest, deliverLateQuestionAnswer, devPodsThreads, directTurnDispatchClaims, drainQueuedSends,
  engineReference, registry, finishUntilRuns, guardedSendSchema, handoffs, harnessCommandSource,
  harnessCommandSpeaker, harnessCommands, isBotActCard, isConfidentialMemoryCard, isInternalTurn,
  liveTurnByThread, liveVoiceUtteranceByThread, masteryThreadModel, messageSender, misuseActor, noteStreamSend,
  followUpPreference, orgAdminCaller, orgFullAccessPolicy, orgJoinsRunningTurn, ownPageContext,
  parksBehindCoordination, phoneSecretSubmissions, policyModelRefusal, preemptAtSafePoint, recordAchievements,
  recordMastery, refreshUnsetModelSelections, requestBehavior, requestedTaskBot, store, threadsShownTo,
  scopedThreadViewer, isAgentConversation, resolveAndSendCwAction, resolveAndSendEmailDraft,
  resolveAndSendMeeting, resolveAndSendPhoneCallConsent, resolveAndSendModel, resolveAndSendProfile,
  resolveAndSendRoutine, resolveAndSendRule, memberRulesChange, resolveAndSendTeamSetup, resolveAndSendTrust,
  resolveImessageCard, resolveReplyTarget, resolveSkillRequest, revokeInternalCapabilitiesForThread,
  routableSteers, routeThreadId, connectorThread, routineActor, routineKeyReveal, ruleManager,
  runningRequestText, runningTurnInstance, engineSteersImages, saveOwnerRuleFromCard, sendSequencer,
  sendSkillResolution, sessions, settleBotActCard, settleConfidentialMemoryCard, soloGoalReceipts, soloGoals,
  startCallBrainTurn, startDuplexCallTurn, startOfflineBriefTurn, startOrQueueDirectMessage, startParallelTask,
  startTurn, stepUpAnswerOf, stepUpGate, idleThreads, stopDirectThreadByPerson, stopParallelTask,
  stoppingThreads, teamSetupApplyRefusal, terminalAnswerExtras, terminalFeature, terminalPrincipalId, threadBusy,
  turnSelection, usageTriggerFor, videoGenerations, viewerBotLevel, voiceCalls, voiceLatency,
  widgetPressesInFlight,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createFeedbackRoutes({ dataDir: DATA_DIR, service: feedbackService, actorPrincipalId }));
  ROUTES.push(createBotsMessagesRoutes({
    codeChangeScope, codeChangePrincipal, botmailConfined, acceptDirectSend,
    feedback: feedbackService,
    // #3471: a waiting card skipped (never a deny): closed, the turn told
    skipWaitingCard: (threadId: string, requestId: string) => waitingCardSkip.skipCard(threadId, requestId),
    // #3431: the first question at the end of a new bot's intro
    proactiveIntroQuestion,
    // #2633: a question declined from an AI client is told to the bot in the
    // language of the person who declined it.
    questionDeclinedText: (auth: RequestAuth) => serverApprovalWords(languageOfRequest(auth)).t("question.card.declinedByClient"),
    // #3514: a declined card ends the turn that posted it at its safe point
    cardTurnSettled,
    // 2026-11-05 (#2032): chat no longer picks a role; Flow routines use actAs
    pickPerspicaxRole: (_bot: BotRecord, _threadId: string, _auth: RequestAuth, _slug: string) => {},
    originApprovals,
    approvalBus,
    ADMIN_APPROVAL_REQUIRED,
    CONFIDENTIAL_CARD_DELEGATED,
    DESKTOP_MANAGED,
    DUPLEX_JOIN_RUNNING_TURN,
    HOSTED_WORKSPACE,
    IDENTITY,
    achievementCallStarts,
    activeGroupTurnForBot,
    actorPrincipalId,
    adminApprovalCheck,
    answerRequest,
    answeringCardAs,
    appendSoloGoalRow,
    approvalAnswerRefusal,
    autoRoutableThread,
    botAtThreadCapacity,
    botForThread,
    browserIntegration,
    browserLive,
    busyClassifyEngine,
    cancelDirectTurnDispatch,
    cancelGroupTurnOperations,
    cardAnswerRefusal,
    cfg,
    clearUnattended,
    closeCutToolRows,
    closeOpenApprovals,
    cloudOwnerSession,
    commandRememberRefusal,
    computerSelectionTurns,
    confirmStop,
    currentBrowserSession,
    delegatedRequest,
    deliverLateQuestionAnswer,
    devPodsThreads,
    directTurnDispatchClaims,
    drainQueuedSends,
    engineReference,
    get enginesRead() { return liveDeps.enginesRead; },
    engineRead: (instanceId: string) => registry.engineRead(instanceId),
    finishUntilRuns,
    guardedSendSchema,
    handoffs,
    harnessCommandSource,
    harnessCommandSpeaker,
    harnessCommands,
    isBotActCard,
    isConfidentialMemoryCard,
    isInternalTurn,
    liveTurnByThread,
    liveVoiceUtteranceByThread,
    masteryThreadModel,
    messageSender,
    misuseActor,
    noteStreamSend,
    followUpPreference,
    orgAdminCaller,
    orgFullAccessPolicy,
    orgJoinsRunningTurn,
    ownPageContext,
    parksBehindCoordination,
    phoneSecretSubmissions,
    policyModelRefusal,
    preemptAtSafePoint,
    recordAchievements,
    recordMastery,
    refreshUnsetModelSelections,
    registry,
    requestBehavior,
    requestedTaskBot,
    requirePinnedClientThread: (auth: RequestAuth, req: IncomingMessage, botId: string, threadId: unknown) => {
      const owner = store.bot(botId);
      if (threadId === undefined &&
        (auth.kind === "session" || req.headers["x-openmausbot-companion"] === "1") &&
        (owner ? threadsShownTo(owner, store.tasks(botId), scopedThreadViewer()) : store.tasks(botId)).filter((task) => !isAgentConversation(task)).length > 1) {
        throw Object.assign(new Error("This bot has several conversations and the change did not say which one. Open the conversation to change, then try again."), { status: 409, code: "thread_required" });
      }
    },
    resolveAndSendCwAction,
    resolveAndSendEmailDraft,
    resolveAndSendMeeting,
    resolveAndSendPhoneCallConsent,
    resolveAndSendModel,
    resolveAndSendProfile,
    resolveAndSendRoutine,
    resolveAndSendRule, memberRulesChange,
    resolveAndSendTeamSetup,
    resolveAndSendTrust,
    resolveImessageCard,
    resolveReplyTarget,
    resolveSkillRequest,
    revokeInternalCapabilitiesForThread,
    routableSteers,
    routeThreadId,
    connectorThread,
    routineActor,
    routineKeyReveal,
    routines: liveDeps.routines,
    ruleManager,
    runningRequestText,
    runningTurnInstance,
    engineSteersImages,
    saveOwnerRuleFromCard,
    scopedThreadViewer,
    sendSequencer,
    sendSkillResolution,
    sessions,
    settleBotActCard,
    settleConfidentialMemoryCard,
    soloGoalReceipts,
    soloGoals,
    startCallBrainTurn,
    startDuplexCallTurn,
    startOfflineBriefTurn,
    startOrQueueDirectMessage,
    startParallelTask,
    startTurn,
    stepUpAnswerOf,
    stepUpGate,
    idleThreads,
    stopDirectThreadByPerson,
    stopParallelTask,
    stoppingThreads,
    store,
    teamSetupApplyRefusal,
    terminalAnswerExtras,
    terminalFeature,
    terminalPrincipalId,
    threadBusy,
    turnSelection,
    usageTriggerFor,
    videoGenerations,
    viewerBotLevel,
    voiceCalls,
    voiceLatency,
    widgetPressesInFlight,
    get workspaceAccess() { return liveDeps.workspaceAccess; }
  }));
}
