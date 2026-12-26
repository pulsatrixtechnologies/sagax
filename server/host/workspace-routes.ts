// @ts-nocheck

export function registerPreferenceImportRoutesGroup({
  ROUTES, createPreferenceImportRoutes, preferenceStore, store, channelFilterViewerId, effectiveBotOwner,
  createBotTaskRoutes, botWaitPanel, botTaskStore, authzViewerFromId, canOnBot, botFacts, sameBotTaskOwner,
}: Record<string, any>) {
  ROUTES.push(createPreferenceImportRoutes({
    preferences: () => preferenceStore,
    isOwnPrimary: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot?.chiefOfStaff) return false;
      const viewerId = channelFilterViewerId(auth);
      if (!viewerId) return true;
      return effectiveBotOwner(bot) === viewerId;
    }
  }));
  ROUTES.push(createBotTaskRoutes({ ...botWaitPanel.deps(), tasks: () => botTaskStore,
    mayUseBot: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      const viewerId = channelFilterViewerId(auth);
      if (!viewerId) return true;
      const viewer = authzViewerFromId(viewerId);
      return Boolean(viewer && canOnBot(viewer, "bot.use", botFacts(bot)));
    },
    owner: (auth) => channelFilterViewerId(auth) ?? undefined,
    // the same rule as the bot's own list (sameBotTaskOwner, without case)
    mayView: (auth, task) => sameBotTaskOwner(task.ownerId, channelFilterViewerId(auth))
  }));
}

export function registerWatchableResourcesRoutes({ ROUTES, createWatchableResourcesRoutes, store, IDENTITY, localPrincipalId }: Record<string, any>, liveDeps: Record<string, any>) {
  // #4250: what the viewer can watch in their products, for the routine editor.
  ROUTES.push(createWatchableResourcesRoutes({
    bot: (id) => store.bot(id),
    viewer: (auth) => {
      if (IDENTITY.kind !== "perspicax") return null;
      const acting = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() : localPrincipalId();
      return acting || null;
    },
    list: async (principalId, signal) => liveDeps.perspicaxMcp ? liveDeps.perspicaxMcp.watchableResources(principalId, signal) : null,
  }));
}

export function registerXaiMarketplaceRoutesGroup({
  ROUTES, createXaiMarketplaceRoutes, xaiMarketplace, createMyChromeRoutes, myChrome, store, myChromeBotHasShell,
  adminOrDelegate, DESKTOP_MANAGED, isBotActSession, MY_CHROME_PROFILE, currentBrowserSession,
  createBrowserNetworkRoutes, builtInBrowserEnabled, cfg, browserIntegration, HOSTED_WORKSPACE,
  browserNetworkDebug,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createXaiMarketplaceRoutes({ source: xaiMarketplace }));
  ROUTES.push(createMyChromeRoutes({
    service: () => myChrome,
    botsWithShell: () => store.bots.filter((bot) => myChromeBotHasShell(bot.id)).map((bot) => bot.id),
    // The person, never a bot acting for them: on a headless server a bot's
    // shell is a loopback caller too and must not grant itself a site or
    // resume after Stop (security review 2026-10-20, #834). Loopback counts
    // only on the desktop, whose mutations carry Electron's capability.
    allowed: (auth) => {
      if (!adminOrDelegate(auth, "server.settings")) return false;
      if (auth.kind === "loopback") return DESKTOP_MANAGED && auth.trust !== "service";
      if (auth.session.ephemeral || isBotActSession(auth.session)) return false;
      const principalId = auth.session.principalId?.trim();
      return Boolean(principalId && !principalId.startsWith("anon:"));
    },
    botFor: (session) => {
      const bot = store.bots.find((candidate) => candidate.browserProfile === MY_CHROME_PROFILE && currentBrowserSession(candidate.id, MY_CHROME_PROFILE) === session);
      return bot ? { id: bot.id, name: bot.name } : null;
    }
  }));
  ROUTES.push(createBrowserNetworkRoutes({
    bot: (id) => store.bot(id) ?? null,
    browserEnabled: () => builtInBrowserEnabled(cfg),
    browser: (botId, profile) => browserIntegration(botId, profile),
    authorizeWorkspace: async (req, auth) => {
      if (!HOSTED_WORKSPACE || auth.kind !== "session") return null;
      return liveDeps.workspaceAccess ? await liveDeps.workspaceAccess.authorize(req, auth) : { status: 503, error: "Workspace sign-in is unavailable." };
    },
    debug: browserNetworkDebug
  }));
}

export function registerBotPresetRoutesGroup({
  ROUTES, createBotPresetRoutes, presetStore, orgInstallStatuses, createTtsProviderRoutes, adminOrDelegate, tts,
  cfg, store, saveConfig, parseConfigPatch, loadConfig, configStatus, broadcast, viewerIdentity, orgXaiMediaView,
  configForPerson, configForAccess, createUserPreferenceRoutes, syncedPreferenceStore, localPrincipalId,
  IDENTITY, createViewerBotOverrideRoutes, viewerBotOverrideStore, listedBotVisible,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createBotPresetRoutes({ presets: presetStore, orgStatuses: orgInstallStatuses }));
  // The voice engine alone, for the phone's Voice engine picker (iOS parity).
  ROUTES.push(createTtsProviderRoutes({
    delegate: (auth) => adminOrDelegate(auth, "server.settings"),
    current: () => tts.voiceProvider(cfg),
    busy: () => liveDeps.providerConfigBusy,
    apply: (provider, clearVoices) => {
      // The same rule as PUT /api/config: a provider's voice ids never carry
      // over to another provider, and bot voices go first (see that route).
      if (clearVoices) store.clearVoiceSelections();
      saveConfig(parseConfigPatch({ tts: { provider, ...(clearVoices ? { voice: "" } : {}) } }));
      Object.assign(cfg, loadConfig());
      const status = configStatus();
      broadcast({ kind: "config", ...status });
      return status;
    },
    view: (auth, status) => { const viewer = viewerIdentity(auth); return orgXaiMediaView(configForPerson(configForAccess(status as ReturnType<typeof configStatus>, auth.scopes.includes("admin")), viewer), viewer); }
  }));
  ROUTES.push(createUserPreferenceRoutes({
    store: syncedPreferenceStore,
    localPrincipal: localPrincipalId,
    organization: () => IDENTITY.kind === "perspicax"
  }));
  ROUTES.push(createViewerBotOverrideRoutes({
    store: viewerBotOverrideStore,
    organization: () => IDENTITY.kind === "perspicax",
    bot: (id) => store.bot(id) ?? null,
    // 2026-10-27: a bot the person cannot see answers like a missing one
    sees: (principalId, id) => {
      const bot = store.bot(id);
      return Boolean(bot) && listedBotVisible(bot!, principalId);
    }
  }));
}

export function registerAchievementRoutesGroup({
  ROUTES, createAchievementRoutes, achievementStore, createProfileCardAccess, getLeafHost, actorPrincipalId,
  broadcast, IDENTITY, engineLogins, principals, providersOfDriver, claudeAccountLinked, resolveClaudeConfigDir,
  join, LOGIN_MARKER, soloClaudeAccountLinked, existsSync, cfg, soloClaudeLinkCache, claudeSignedIn,
  soloClaudeCli, writeFileAtomic, createMediaWidgetRoutes,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // A person's achievements (server/achievements/achievements.ts), on every server.
  ROUTES.push(createAchievementRoutes({
    store: achievementStore,
    // a person's card (my profile v2): what it may name, what a colleague gets
    card: createProfileCardAccess(getLeafHost),
    person: (auth) => actorPrincipalId(auth) || null,
    unlocked: (person, unlocked) => broadcast({ kind: "achievements", audience: person, unlocked }),
    linked: (person) => {
      if (IDENTITY.kind === "perspicax") {
        const signedIn = engineLogins?.signedInAny(person, "claudeAgent") === true;
        const sub = principals.byId(person)?.subject?.iss === IDENTITY.issuer ? principals.byId(person)?.subject?.sub : undefined;
        const held = sub ? liveDeps.perspicaxDirectory?.providerKeys(sub) ?? [] : [];
        const myKey = providersOfDriver("claudeAgent").some((provider) => held.includes(provider));
        return claudeAccountLinked({ signedIn, myKey, orgKey: false });
      }
      // Marker or own key is enough. Otherwise ask the CLI once per process
      // (claude auth status), then write the marker. Never read .credentials.json.
      let dir: string;
      try {
        dir = resolveClaudeConfigDir(undefined, process.env);
      } catch {
        return false;
      }
      const markerPath = join(dir, LOGIN_MARKER);
      return soloClaudeAccountLinked({
        loginMarker: existsSync(markerPath),
        anthropicConfigured: Boolean(cfg.anthropic?.key),
        cache: soloClaudeLinkCache,
        probe: () => claudeSignedIn(soloClaudeCli(), process.env),
        writeMarker: () => writeFileAtomic(markerPath, JSON.stringify({ at: Date.now() }), { mode: 0o600 })
      });
    }
  }));
  ROUTES.push(createMediaWidgetRoutes());
}

export function registerDesktopBridgeRoutesGroup({
  ROUTES, createDesktopBridgeRoutes, IDENTITY, desktopBridges, desktopTunnels, bridgeAudit, workplacePreference,
  desktopLocalModels, myPhones, createProfileSummaryRoutes, memoryEntriesOf, bridgePerson, listMyDevices,
  createDesktopAppearanceRoutes, createDesktopAppearanceStore, DATA_DIR, createSignalSettingsRoutes,
  userPreferenceStore, localPrincipalId,
}: Record<string, any>) {
  ROUTES.push(createDesktopBridgeRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    bridges: desktopBridges, tunnels: desktopTunnels, audit: bridgeAudit,
    workplace: (person) => workplacePreference(person),
    localModels: desktopLocalModels,
    phones: myPhones,
  }));
  // The numbers behind the My profile sections (server/routes/profile-summary.ts).
  ROUTES.push(createProfileSummaryRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    memory: (auth) => memoryEntriesOf(auth),
    devices: (auth) => {
      const person = bridgePerson(auth, IDENTITY.kind === "perspicax");
      return person && auth.kind === "session" ? listMyDevices(desktopBridges, myPhones, person, auth.session.id) : [];
    },
  }));
  // A personal computer hands its look to the paired phone (shared/desktop-appearance.ts).
  ROUTES.push(createDesktopAppearanceRoutes({ store: createDesktopAppearanceStore(DATA_DIR), organization: () => IDENTITY.kind === "perspicax" }));

  // #2695: budget and quiet hours on a personal computer (no preference sync)
  ROUTES.push(createSignalSettingsRoutes({
    store: {
      get: () => userPreferenceStore.get(localPrincipalId()).preferences ?? {},
      merge: (set, remove) => { userPreferenceStore.merge(localPrincipalId(), set, remove); }
    },
    organization: () => IDENTITY.kind === "perspicax"
  }));
}

export function registerMemoryManagerRoutesGroup({
  ROUTES, createMemoryManagerRoutes, store, IDENTITY, viewerBotLevel, orgAdminCaller, botMemoryMayEdit,
  botMemoryReachable, memoryPrincipal, teamMemoryKeyForAuth, consoleMemoryMirror, teamMemory,
  teamMemoryPersonScoped, teamMemoryUnclaimedReader, UNCLAIMED_MEMORY_KEY, teamMemoryMayListAll,
  sectionContextLabel, createBotMemoryRoutes, memoryUpkeep, semanticIndex, aboutMeOwnerOf, personAboutMe,
  createBotWorkspaceRoutes, ownerOrAdminOf, callerBotsReadOnly, isProjectPerson, scopedThreadViewer,
  localPrincipalId, effectiveBotOwner, createBotRulesRoutes, DESKTOP_MANAGED, adminActivityRecording,
  appendAdminAction, DATA_DIR, adminActorFor, createBotSkillUploadRoutes, botSkillsRefusal, listSkills,
  installSkill, createShownPathRoutes, removeSkill, createSignInCardRoutes, settleSignIn, createRoomHoldRoutes,
  setRoomHold, publicGroupState, createBrowserSiteRoutes, callerOwnsBot, sharedBrowserProfileValue,
  browserEngineStatus, browserProfilePartitionTarget, cfg, browserSessionId, currentBrowserSession,
  effectiveBrowserProfile, MY_CHROME_PROFILE, browserEngineAttachCdpUrl, browserSessionSpec,
  browserEngineEncryptionKey, listSignedInSites, signOutOfSites, createUsageRoutes, surfaceLedger,
  sessionPrincipal, readUsage, foldedSurfaceThreads, isSurfaceBot, operatorPrices, spendState,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** Whether GET /api/bots/<id>/memory answers this caller: the request
   * gate's bot visibility and channel checks (the "Bot visibility" and
   * "private threads" blocks of the request handler), then the memory
   * routes' gate. The Memory page lists only these bots: an organization
   * admin used to see every bot there and got "no such bot" on opening one
   * whose Direct is someone else's (2026-11-02). */
  ROUTES.push(createMemoryManagerRoutes({
    bots: (auth) => store.bots.filter((bot) => !bot.hidden).filter((bot) => {
      if (IDENTITY.kind !== "perspicax") return true;
      return viewerBotLevel(auth, bot) !== null || orgAdminCaller(auth);
    }).map((bot) => ({
      id: bot.id,
      name: bot.name,
      mayWrite: botMemoryMayEdit(auth, bot.id),
      temporary: Boolean(bot.temporary),
    })),
    botReachable: botMemoryReachable,
    // #4461: console edits and deletes reach local team memory when the page opens
    syncFromConsole: (auth) => {
      if (IDENTITY.kind !== "perspicax" || auth.kind !== "session") return;
      const who = memoryPrincipal(auth, IDENTITY.issuer);
      if (!who) return;
      const key = teamMemoryKeyForAuth(auth, "");
      void consoleMemoryMirror.pullForPrincipal(who.principalId, {
        applyTeamEdit: (entryId, body, title) => {
          try {
            teamMemory.update(key, entryId, { name: title, detail: body });
          } catch {
            /* a conflict or oversize body never blocks the Memory page */
          }
        },
        applyTeamDelete: (entryId) => {
          teamMemory.remove(key, entryId);
        },
      });
    },
    teamSections: (auth) => {
      // #4460: on an organization server, each person sees their own
      // memory (their bots' entries, the ones moved out of a shared team
      // memory among them), never another person's, an admin included
      if (teamMemoryPersonScoped()) {
        if (auth.kind === "loopback" && auth.trust === "service") return [];
        const entries = teamMemory.list(teamMemoryKeyForAuth(auth, ""));
        const own = { section: "", label: "Your memory", mayWrite: true, count: entries.length, owner: "self" as const };
        // the entries that left a shared memory with no known author were the
        // whole server's: its admins list, edit, delete or publish them
        const unclaimed = teamMemoryUnclaimedReader(auth) ? teamMemory.list(UNCLAIMED_MEMORY_KEY) : [];
        return unclaimed.length
          ? [own, { section: UNCLAIMED_MEMORY_KEY, label: "No known author", mayWrite: true, count: unclaimed.length, owner: "unclaimed" as const }]
          : [own];
      }
      if (!teamMemoryMayListAll(auth)) return [];
      const names = new Set<string>(["", ...store.sections]);
      return [...names].map((section) => {
        const entries = teamMemory.list(section);
        return {
          section,
          label: sectionContextLabel(section),
          mayWrite: true,
          count: entries.length,
        };
      });
    },
    perspicax: (auth) => {
      if (IDENTITY.kind !== "perspicax") return { available: false, reason: "solo" as const };
      if (!liveDeps.perspicaxDirectory?.linkBearer()) return { available: false, reason: "link" as const };
      if (auth.kind !== "session" || !auth.session.idp?.sub) return { available: false, reason: "sign_in" as const };
      return { available: true };
    },
  }));
  ROUTES.push(createBotMemoryRoutes({
    bot: (id) => store.bot(id),
    // the Soul edit's gate, as for the Files category below
    mayEdit: botMemoryMayEdit,
    taskByThread: (botId, threadId) => store.taskByThread(botId, threadId),
    upkeep: memoryUpkeep,
    // the bot's Memory settings: recall by meaning, over its memory and its own chats
    semantic: (botId) => {
      const bot = store.bot(botId);
      return semanticIndex.status(botId, bot ? [bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)] : []);
    },
    aboutMeOwner: aboutMeOwnerOf,
    aboutMe: (owner) => personAboutMe.read(owner),
    saveAboutMe: (owner, aboutMe) => personAboutMe.save(owner, aboutMe)
  }));
  // The persona editor's Files category: the workspace tree, downloads, and
  // document renames, RULES.md and docs/ saves (server/routes/bot-workspace.ts).
  // The Soul edit's gate: owner or admin.
  ROUTES.push(createBotWorkspaceRoutes({
    bot: (id) => store.bot(id),
    // the Soul edit's gate (PATCH /api/bots/:id): admin, owner or edit grant;
    // never a person who may only use shared bots
    mayEdit: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && ownerOrAdminOf(auth, bot!) && !callerBotsReadOnly(auth);
    },
    // projects/ only for the project person, as the project's own routes
    projectPerson: (botId) => isProjectPerson({ scopedThreadViewer, localPrincipalId, effectiveBotOwner }, store.bot(botId) ?? {})
  }));
  // The persona editor's Rules section as rule sets (server/routes/bot-rules.ts,
  // server/rules/rule-sets.ts): the Soul edit's gate, like the Files category.
  ROUTES.push(createBotRulesRoutes({
    bot: (id) => store.bot(id),
    mayEdit: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && ownerOrAdminOf(auth, bot!) && !callerBotsReadOnly(auth);
    },
    audit: (auth, req, row) => {
      if (DESKTOP_MANAGED || !adminActivityRecording()) return;
      appendAdminAction(DATA_DIR, {
        category: "bot",
        action: row.action,
        target: { kind: "bot", id: row.botId, ...(store.bot(row.botId)?.name ? { name: store.bot(row.botId)!.name } : {}) },
        changed: [`rules.${row.setId}`, ...(row.changed ?? []).map((field) => `rules.${row.setId}.${field}`)],
        ...(row.before ? { before: row.before } : {}),
        ...(row.after ? { after: row.after } : {}),
        actor: adminActorFor(auth, req)
      });
    }
  }));
  /** Who may read (change false) or change a bot's skills: on an
   * organization server, a person who may use the bot reads them and its
   * owner, a manager or an organization admin changes them (#65 rights),
   * with their existing bot ownership. */
  // Skills > Upload (server/routes/bot-skill-upload.ts): SKILL.md files and
  // zipped skill folders, previewed, then added disabled like an import.
  ROUTES.push(createBotSkillUploadRoutes({
    bot: (id) => store.bot(id),
    refusal: (auth, botId) => botSkillsRefusal(auth, botId, true),
    existingNames: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return [];
      return [...new Set([...listSkills(botId).map((skill) => skill.name), ...(bot.assignedSkills ?? [])])];
    },
    install: (botId, source, files, enabled) => installSkill(botId, source, files, undefined, enabled),
    audit: (auth, req, row) => {
      if (DESKTOP_MANAGED || !adminActivityRecording()) return;
      appendAdminAction(DATA_DIR, {
        category: "bot",
        action: "bot.skill-upload",
        target: { kind: "bot", id: row.botId, ...(store.bot(row.botId)?.name ? { name: store.bot(row.botId)!.name } : {}) },
        changed: row.names.map((name) => `skills.${name}`),
        after: { skills: row.names, files: row.files, enabled: row.enabled },
        actor: adminActorFor(auth, req)
      });
    }
  }));
  // A path shown once (server/routes/shown-path.ts): preview, save disabled, or refuse.
  // Replacing a skill of the same name needs replace: true. Uploaded skills stay.
  ROUTES.push(createShownPathRoutes({
    bot: (id) => store.bot(id),
    refusal: (auth, botId) => botSkillsRefusal(auth, botId, true),
    existingNames: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return [];
      return [...new Set([...listSkills(botId).map((skill) => skill.name), ...(bot.assignedSkills ?? [])])];
    },
    install: (botId, source, files) => installSkill(botId, source, files),
    remove: (botId, name) => removeSkill(botId, name),
    audit: (auth, req, row) => {
      if (DESKTOP_MANAGED || !adminActivityRecording()) return;
      appendAdminAction(DATA_DIR, {
        category: "bot",
        action: "bot.shown-path",
        target: { kind: "bot", id: row.botId, ...(store.bot(row.botId)?.name ? { name: store.bot(row.botId)!.name } : {}) },
        changed: [`skills.${row.name}`],
        after: { skill: row.name, replaced: row.replaced, enabled: false },
        actor: adminActorFor(auth, req)
      });
    }
  }));
  ROUTES.push(createSignInCardRoutes({ settle: settleSignIn }));
  ROUTES.push(createRoomHoldRoutes({
    group: (id) => store.group(id),
    setHold: (groupId, botId, held) => {
      const updated = setRoomHold(groupId, botId, held);
      return updated ? publicGroupState(updated) : null;
    },
  }));
  ROUTES.push(createBrowserSiteRoutes({
    // #4471: a person reaches the browser of their own bot; a profile several
    // bots share stays an admin's.
    refusal: (auth, which) => {
      if (auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin")) return null;
      if ("profile" in which) return { status: 403, error: "A shared browser profile holds the sign-ins of several bots: only an administrator manages it.", code: "shared_browser_profile" };
      const bot = store.bot(which.bot);
      if (!bot) return { status: 404, error: "no such bot" };
      if (!callerOwnsBot(auth, bot)) return { status: 404, error: "no such bot" };
      if (sharedBrowserProfileValue(bot.browserProfile)) return { status: 403, error: "This bot uses a shared browser profile, which holds the sign-ins of several bots: only an administrator manages it.", code: "shared_browser_profile" };
      return null;
    },
    target: (which) => {
      const engine = browserEngineStatus();
      if (engine.kind !== "ready") return { status: 409, error: engine.reason };
      let session: string;
      let profile: string | undefined;
      if ("profile" in which) {
        const target = browserProfilePartitionTarget(cfg, which.profile);
        if (!target) return { status: 404, error: "This browser profile was removed." };
        session = browserSessionId("", target.partitionId);
        profile = target.profileId;
      } else {
        const bot = store.bot(which.bot);
        if (!bot) return { status: 404, error: "no such bot" };
        if (bot.browserProfile === "guest") return { status: 409, error: "A temporary browser saves no sign-ins." };
        session = currentBrowserSession(bot.id, bot.browserProfile);
        profile = effectiveBrowserProfile(bot.id, bot.browserProfile);
      }
      // My Chrome, or a Chrome attached over CDP, is the person's own: its
      // sign-ins are theirs to manage in Chrome, never read or cleared here.
      if (profile === MY_CHROME_PROFILE || browserEngineAttachCdpUrl(cfg) !== null) {
        return { status: 409, error: "This browser is your own Chrome. Sign in and out of sites there." };
      }
      return { binaryPath: engine.binaryPath, session, env: browserSessionSpec(engine.binaryPath, session, profile).env, encryptionKey: browserEngineEncryptionKey() };
    },
    list: (target) => listSignedInSites(target),
    signOut: (target, site) => signOutOfSites(target, site),
  }));
  // The usage ledger (JSON and CSV). Admin scope stays in server/auth/request-auth.ts.
  ROUTES.push(createUsageRoutes({
    dataDir: DATA_DIR,
    // lot S1: another person's surface bot as one total per person
    ledgerFor: (rows, auth, range) => surfaceLedger(rows, range, sessionPrincipal(auth) ?? null, (months) => readUsage(DATA_DIR, months)),
    // its tool calls too: from the rows, and from its live conversations (a turn not booked yet)
    hiddenThreads: (rows, auth) => {
      const viewer = sessionPrincipal(auth)?.trim().toLowerCase() ?? null;
      const hidden = foldedSurfaceThreads(rows, viewer);
      for (const bot of store.bots) if (isSurfaceBot(bot) && bot.temporary!.ownerPrincipalId !== viewer) for (const task of store.tasks(bot.id)) hidden.add(task.threadId);
      return hidden;
    },
    prices: operatorPrices,
    budget: () => spendState(cfg, DATA_DIR),
    currency: () => cfg.billing?.currency ?? "USD",
    organization: () => IDENTITY.kind === "perspicax"
  }));
}

export function registerTelemetryRoutesGroup({
  ROUTES, createTelemetryRoutes, telemetrySettings, tracer, createThreadModelRoutes, store, threadBusy,
  hostedModels, publicBot, createBotVersionRoutes, ownerOrAdminOf, flushProfileHistory, readHistory,
  profileRevision, parseBotProfilePatch, profileSnapshot, recordProfileChange, historyWriterOf,
  recordPersonaSave, wireBot, broadcast, createUndoRoutes, approvalAnswerRefusal, cardAnswerRefusal,
  withDecisionActor, decisionActorFor, undoAppliedChange, routineActor, createBotLibraryRoutes,
  scopedThreadViewer, privateThreads, threadsShownTo, canOnBot, authzViewerFromId, botFacts,
  libraryThreadsOfSharedBot, activePath, libraryThreadFiles, collectTeamSkills, TeamExportError,
  createTeamPackageExport, cfg, packageSummary,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // OTLP export settings (#2609), admin scope.
  ROUTES.push(createTelemetryRoutes({ store: telemetrySettings, tracer }));
  // "Switch them too": a bot's threads on a model of their own follow its model again.
  ROUTES.push(createThreadModelRoutes({
    bot: (id) => store.bot(id),
    busy: (botId, threadId) => threadBusy(botId, threadId),
    follow: (botId, threadIds) => store.followBotModel(botId, threadIds, (from, to) => hostedModels?.resetTask(from, to) ?? {}),
    // Like updateBotDefault on a thread: on a Cloud home, the owner's alone.
    mayChangeModel: (_auth) => true,
    reply: (botId) => publicBot(store.bot(botId)!)
  }));
  // Undo on the one-line receipt of a change that applied without a person.
  // Changes as a version history: restore a whole version (2026-10-15).
  ROUTES.push(createBotVersionRoutes({
    exists: (botId) => Boolean(store.bot(botId)),
    ownerOrAdmin: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && ownerOrAdminOf(auth, bot!);
    },
    rows: async (botId) => {
      await flushProfileHistory(botId);
      return readHistory(botId, Number.MAX_SAFE_INTEGER).reverse();
    },
    revision: (botId) => {
      const bot = store.bot(botId);
      return bot ? profileRevision(bot) : null;
    },
    apply: (auth, botId, patch) => {
      const bot = store.bot(botId);
      if (!bot) return { status: 404, error: "no such bot" };
      const parsed = parseBotProfilePatch(patch, true);
      if (!parsed.ok) return { status: 400, error: parsed.error };
      const before = profileSnapshot(bot);
      // #5019: a version comes back as it was, never sorted again
      const updated = store.patchBotProfile(botId, parsed.patch, { soulWrite: "restore" });
      if (!updated) return { status: 404, error: "no such bot" };
      recordProfileChange(botId, "user", "restore", before, profileSnapshot(updated), historyWriterOf(auth));
      recordPersonaSave(auth, botId, before, profileSnapshot(updated));
      const visible = wireBot(updated);
      broadcast({ kind: "bot", bot: visible });
      return { bot: visible };
    }
  }));
  ROUTES.push(createUndoRoutes({
    // Undo answers the card like "allow" does: owner-only first (approvalAnswerRefusal), then who may answer in this thread.
    refusal: (auth, threadId, requestId) => approvalAnswerRefusal(auth, threadId, requestId) ?? cardAnswerRefusal(auth, threadId, requestId, "allow"),
    undo: (auth, res, threadId, requestId) => withDecisionActor(decisionActorFor(auth), () => undoAppliedChange(res, threadId, requestId, routineActor(auth)?.actorPrincipalId))
  }));
  // The bot profile's Links, Media and Files tabs and Share as Template
  // (server/routes/bot-library.ts, iOS parity). When the bot is shared, the
  // library covers every non-confidential thread of the share (#2019).
  ROUTES.push(createBotLibraryRoutes<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    threadsFor: (bot) => {
      const viewer = scopedThreadViewer();
      if (!viewer || !privateThreads()) {
        const shown = threadsShownTo(bot, store.tasks(bot.id), viewer).map((task) => task.threadId);
        return viewer ? shown : [bot.threadId, ...shown];
      }
      const mayUse = Boolean(canOnBot(authzViewerFromId(viewer), "bot.use", botFacts(bot)));
      return libraryThreadsOfSharedBot(store.tasks(bot.id), mayUse, bot.threadId);
    },
    messages: (threadId) => activePath(store.messagesFor(threadId), store.activeLeaf(threadId)),
    files: libraryThreadFiles,
    mayExport: ownerOrAdminOf,
    exportBot: (bot) => {
      const skills = collectTeamSkills([bot], "all");
      if (!skills.ok) throw new TeamExportError(skills.error);
      const exported = createTeamPackageExport({
        team: bot.section?.trim() ?? "",
        name: bot.name,
        authorName: cfg.profile?.name?.trim(),
        bots: [bot],
        groups: [],
        routines: liveDeps.routines!.listRoutines().filter((routine) => routine.botId === bot.id),
        published: null,
        skillsByBot: skills.skillsByBot,
        skillSelection: "all",
        mcpServers: cfg.mcpServers ?? {},
        skipped: skills.skipped
      });
      return { document: exported.document, filename: exported.filename, redacted: exported.redacted, skipped: exported.skipped, summary: packageSummary(exported.document) };
    }
  }));
}
