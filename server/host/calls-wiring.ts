// @ts-nocheck
import type { LiveSocket } from "../voice/live-call-controller.ts";
import type { EffortLevel } from "../../shared/model-selection.ts";
import type { TeamExportImportRouteDeps } from "../routes/team-export-import.ts";

export function buildHarnessChoice({ createHarnessChoice, harnessCatalogFor, IDENTITY, personHarnessDefaults, registry, effortAcceptedByEngine }: Record<string, any>) {
  const harnessChoice = createHarnessChoice({
    catalog: (auth) => harnessCatalogFor(auth as RequestAuth),
    place: () => (IDENTITY.kind === "perspicax" ? "organization" : "solo"),
    defaultsFor: (principalId) => personHarnessDefaults(principalId),
    effortAccepted: (instanceId, effort) => {
      const live = registry.get(instanceId);
      return Boolean(live) && effortAcceptedByEngine(effort as EffortLevel, live!.adapter.capabilities.effortLevels ?? []);
    },
  });
  return harnessChoice;
}

export function buildOrgAdmin({
  createOrgAdminRoutes, IDENTITY, oidcRp, principals, adminPerson, orgAdminBots, surfaceLedger, readUsage,
  DATA_DIR, pendingApprovalsFor, answerCardFromConsole, registeredCustomRuleStore, readOrgAuditPage,
  surfaceRecord, ADMIN_ACTIVITY_CATEGORIES, releaseVersion, orgAdminEngines, appendAdminAction, overviewRoutes,
  orgOverviewDeps, peopleRoutes, orgPeopleDeps, botsRoutes, orgBotsDeps, routineRunsRoutes, orgRoutineRunsDeps,
  routinesRoutes, orgRoutinesDeps, opsRoutes, orgOpsDeps, enginesRoutes, orgEnginesDeps, computersRoutes,
  orgComputersDeps, orgBotAccountConsoleRoutes, getLeafHost, adminBotOf, orgBotReach, orgBotFileRoots,
  orgBotAttachments,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** Slice 7: the console's admin API (server/org/org-admin-routes.ts), answered
   * before the auth gate with a console assertion only. */
  const orgAdmin = createOrgAdminRoutes({
    identity: IDENTITY.kind,
    issuer: IDENTITY.kind === "perspicax" ? IDENTITY.issuer : "",
    publicOrigin: () => (IDENTITY.kind === "perspicax" ? IDENTITY.publicOrigin.replace(/\/+$/, "") : null),
    linkServerId: () => liveDeps.perspicaxDirectory?.serverId() ?? null,
    verify: (token, audience, serverId) => {
      if (!oidcRp) throw new Error("This server has no identity provider configured.");
      return oidcRp.verifyConsoleAssertion(token, audience, serverId);
    },
    principalFor: (iss, sub) => {
      const person = principals.bySubject(iss, sub);
      return person ? { id: person.id, name: adminPerson(person.id).name, disabled: person.disabledAt !== undefined || Boolean(person.consoleDisabled) } : null;
    },
    person: adminPerson,
    teamPeople: (teamIds) => {
      const wanted = new Set(teamIds);
      return principals.list().filter((person) => (person.teams ?? []).some((team) => wanted.has(team.id))).map((person) => person.id);
    },
    bots: orgAdminBots,
    usageRows: (range) => surfaceLedger(readUsage(DATA_DIR, range), range, null, (months) => readUsage(DATA_DIR, months)),
    approvalsFor: (viewer) => pendingApprovalsFor(viewer),
    answer: answerCardFromConsole,
    orgAlwaysAllow: () => {
      try {
        return registeredCustomRuleStore()?.orgPolicy().alwaysAllow ?? true;
      } catch {
        return true;
      }
    },
    audit: (input) => readOrgAuditPage(DATA_DIR, { ...input, hidden: surfaceRecord }),
    auditCategories: ADMIN_ACTIVITY_CATEGORIES,
    version: releaseVersion,
    engines: orgAdminEngines,
    recordAction: (principalId, entry) => appendAdminAction(DATA_DIR, { ...entry, actor: { kind: "person", principalId, via: "console" } }),
    // The console routes of 2026-10-08 (server/org/org-admin-console.ts).
    console: [
      ...overviewRoutes(orgOverviewDeps),
      ...peopleRoutes(orgPeopleDeps),
      ...botsRoutes(orgBotsDeps),
      ...routineRunsRoutes(orgRoutineRunsDeps),
      ...routinesRoutes(orgRoutinesDeps),
      ...opsRoutes(orgOpsDeps),
      ...enginesRoutes(orgEnginesDeps),
      ...computersRoutes(orgComputersDeps),
      ...orgBotAccountConsoleRoutes(getLeafHost),
    ],
    // The console's file browser (Perspicax 2026-10-08, slice 1: read only).
    // lot S1: a surface bot is no admin's to browse (adminBotOf)
    files: {
      reach: (botId) => {
        const bot = adminBotOf(botId);
        return bot ? orgBotReach(bot) : null;
      },
      botFiles: (botId) => {
        const bot = adminBotOf(botId);
        return bot ? { name: bot.name, roots: orgBotFileRoots(bot) } : null;
      },
      attachments: async (botId) => {
        const bot = adminBotOf(botId);
        return bot ? orgBotAttachments(bot) : [];
      },
      record: (principalId, entry) => {
        appendAdminAction(DATA_DIR, {
          category: "bot",
          action: entry.action,
          target: { kind: "bot", id: entry.botId, name: entry.botName },
          after: { root: entry.root, path: entry.path, bytes: entry.bytes },
          actor: { kind: "person", principalId, via: "console" }
        });
      }
    }
  });
  return orgAdmin;
}

export function buildOrgLink({
  createOrgLinkRoutes, IDENTITY, directoryRefresh, orgPersonBySub, grokLiveAccessOf, orgGrokAccountAccess,
  phoneLineVoice, voiceModeDeps, voiceSpeakerOf, getLeafHost,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const orgLink = createOrgLinkRoutes({
    linked: () => IDENTITY.kind === "perspicax" && liveDeps.perspicaxDirectory !== null,
    linkTokenMatches: (token) => liveDeps.perspicaxDirectory?.linkTokenMatches(token) ?? false,
    scheduler: directoryRefresh,
    // #4192: the voice service's live call on the line owner's own Grok
    // sign-in; the person is the one Perspicax names, by this organization's
    // issuer, with the same activity rule as bot email and the bot phone
    person: orgPersonBySub,
    grokSignIn: (principalId) => grokLiveAccessOf(principalId),
    // #5200: the organization's own Grok account, for what names no person
    orgAccount: orgGrokAccountAccess,
    // a phone line's voice: the app's own keys and chains for the person who owns it
    ...phoneLineVoice(voiceModeDeps, voiceSpeakerOf, getLeafHost),
  });
  return orgLink;
}

export function buildLiveCalls({
  LiveCallController, store, liveSignedIn, LiveCallSignedOutError, acceptDirectSend, randomUUID, messageSender,
  usageTriggerFor, speakerFor, personKey, respondToCard, isSteeredMessageQueued, callHistorySender,
  approvalCallerUserId, effectiveBotOwner, broadcast, liveCallKey, cfg, liveSettingsFor,
  credentialVaultPrincipal, liveCallsEnabled, createLiveSession, liveBotFor, liveHistoryFor, liveAttachUrl,
  toUtterances, recordLiveCall, titleLiveCall, callTitleExcerpt, liveCallTitle, redactSecretsInText,
  reportBackgroundError,
}: Record<string, any>) {
  const liveCalls = new LiveCallController({
    store,
    send: async ({ auth, botId, threadId, text, callId }) => {
      // the controller ends the call on this error
      if (!liveSignedIn(auth)) throw new LiveCallSignedOutError();
      const receipt = await acceptDirectSend({
        botId, threadId, text,
        sendId: randomUUID().replaceAll("-", ""),
        sender: messageSender(auth),
        trigger: usageTriggerFor(auth),
        speaker: speakerFor(auth),
        via: "call",
        callId,
        // a person is on the call: these are their words
        personPresent: true, provenance: "person", typed: true,
        // #4216: a new request may start beside the running work; it counts in this person's parallel limit
        ...(auth.kind === "session" ? { principalId: personKey(auth.session) } : {})
      });
      if ("queued" in receipt) return { kind: "queued", queueId: receipt.queueId, ...((receipt as { reason?: string }).reason === "capacity" ? { parallelLimit: true } : {}) };
      // #4216: started beside the running work as its own parallel task
      const parallel = (receipt as { parallel?: { title: string; state: string } }).parallel;
      if (parallel) return { kind: "parallel", messageId: receipt.message.id, title: parallel.title, waiting: parallel.state === "queued" };
      return { kind: receipt.steered ? "steered" : "started", messageId: receipt.message.id };
    },
    respond: async (input) => {
      const result = await respondToCard(input);
      if (result.ok) return { ok: true, ...(result.notice ? { notice: result.notice } : {}) };
      // respondToCard's 401: the session that started the call has ended
      if (result.status === 401) throw new LiveCallSignedOutError();
      return { ok: false, error: result.error };
    },
    // send() queues through the steer queue; an edit or cancel there removes a request undelivered
    queued: isSteeredMessageQueued,
    signedIn: liveSignedIn,
    // the caller's own typed lines carry this sender (none for the owner)
    personKey: (auth) => messageSender(auth)?.id,
    historySender: callHistorySender,
    activity: (botId, threadId) => {
      const task = store.taskByThread(botId, threadId);
      if (!task?.busy) return "idle";
      return task.activity === "waiting-on-you" ? "waiting" : "working";
    },
    // #5147: a call's state reaches the person on the call and the person whose
    // bot it is (sseFrameFor drops the frame for anyone else), never every admin
    audience: ({ auth, botId }) => {
      const bot = store.bot(botId);
      return [approvalCallerUserId(auth), bot ? effectiveBotOwner(bot) : ""];
    },
    broadcast: (frame) => broadcast(frame),
    settings: () => ({ key: liveCallKey(cfg), ...liveSettingsFor(cfg) }),
    principal: credentialVaultPrincipal,
    createSession: ({ key, sdp, botId, threadId, voice, principalId, senderId }) => {
      // Defense in depth: no OpenAI session while Live calls are off (the routes already 404).
      if (!liveCallsEnabled()) throw new Error("Live calls are not available on this server.");
      return createLiveSession({ key, sdp, voice, bot: liveBotFor(botId), history: liveHistoryFor(threadId, botId, principalId, senderId), cloudHome: false });
    },
    // Node's WebSocket (undici) accepts headers in its second argument.
    openSocket: (url, key) => new WebSocket(url, { headers: { authorization: `Bearer ${key}` } } as unknown as string[]) as unknown as LiveSocket,
    attachUrl: (sessionId) => liveAttachUrl(sessionId),
    speakable: (text) => toUtterances(text),
    // A call that went live leaves one "call" row in its chat when it ends:
    // its id, times and length, never anything said on it. With generated
    // titles on, a title patches the row a moment later.
    recordCall: (input) => {
      const row = recordLiveCall({
        chatExists: (botId, threadId) => Boolean(store.taskByThread(botId, threadId)),
        appendMessage: (threadId, message) => store.appendMessage(threadId, message)
      }, input);
      if (row) {
        void titleLiveCall({
          messagesFor: (threadId) => store.messagesFor(threadId),
          patchMessage: (threadId, messageId, patch) => store.patchMessage(threadId, messageId, patch),
          excerpt: callTitleExcerpt,
          title: liveCallTitle,
          scrub: redactSecretsInText
        }, { threadId: input.threadId, row }).catch(reportBackgroundError);
      }
    },
    log: (line) => console.log(line)
  });
  return liveCalls;
}

export function buildTeamExportImportDeps({
  cfg, store, sectionChannels, orgVisibleSections, orgSectionNames, localPrincipalId, sectionKey,
  readSectionContext, teamStorageKeyForAuth, IDENTITY, effectiveBotOwner, creatingBotOwnerId,
  readPublishedLibrary, writePublishedLibrary, readPublishedTeam, writePublishedTeam, defaultsPresetFor,
  collectTeamSkills, starterNotes, checkedExportSkillNames, collectExportSkills, createTeamBackup,
  routinesToCopy, workingFolder, botCreationAllowed, personBotsReadOnly, botsReadOnlyRefusal,
  ownerChosenVisibility, memberImportReset, defaultSelection, packageImportDeps, importTeamBackup, publicBot,
  groupWithThread, broadcast, viewerForApproval, projectBotTranscript, projectGroupTranscript,
  pluginMarketplaces, sessionPrincipal, marketplaceViewer, selectableInstances, registry, selectionContextFor,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const teamExportImportDeps: TeamExportImportRouteDeps = {
    profileName: () => cfg.profile?.name,
    bots: () => store.bots,
    groups: () => store.groups,
    sections: () => store.sections,
    // #2045: export lists and packs only the caller's own teams.
    sectionsFor: (auth) => (sectionChannels ? orgVisibleSections(orgSectionNames(), auth.kind === "session" ? auth.session.principalId?.trim() || undefined : localPrincipalId()) : store.sections),
    sectionKey,
    listRoutines: () => liveDeps.routines!.listRoutines(),
    mcpServers: () => cfg.mcpServers ?? {},
    readSectionContext,
    readSectionContextFor: (auth, section) => {
      const key = teamStorageKeyForAuth(auth, section);
      return key ? readSectionContext(key) : null;
    },
    ownsBot: (bot, auth) => {
      if (IDENTITY.kind !== "perspicax") return true;
      return effectiveBotOwner(bot).trim().toLowerCase() === creatingBotOwnerId(auth).trim().toLowerCase();
    },
    readPublishedLibrary,
    writePublishedLibrary,
    readPublishedTeam,
    writePublishedTeam,
    defaultsPresetFor,
    collectTeamSkills,
    starterNotes,
    checkedExportSkillNames,
    collectExportSkills,
    createBackup: (name) => createTeamBackup(store, routinesToCopy(liveDeps.routines!), name, IDENTITY.kind !== "perspicax" && cfg.profile?.name?.trim() ? { solePersonAuthor: cfg.profile.name.trim() } : {}), // #10400: a single-person server records the owner on authorless room lines
    isPerspicax: () => IDENTITY.kind === "perspicax",
    creatingBotOwnerId,
    workingFolder,
    botCreationAllowed,
    personBotsReadOnly,
    botsReadOnlyRefusal,
    ownerChosenVisibility,
    memberImportReset,
    defaultSelection,
    packageImportDeps,
    store,
    importBackup: (body, selection, options) => importTeamBackup(store, liveDeps.routines!, body, selection as never, options as never),
    sectionChannels,
    publicBot,
    groupWithThread,
    broadcast,
    viewerForApproval,
    projectBotTranscript,
    projectGroupTranscript,
    // I1: "Import as a team" reads a marketplace plugin without installing it.
    readPlugin: (marketplace, plugin, auth) => pluginMarketplaces.readPlugin(marketplace, plugin, sessionPrincipal(auth) ?? undefined, marketplaceViewer(auth)),
    engines: async (auth) => ({
      instances: selectableInstances(await registry.describe()),
      refusal: selectionContextFor(sessionPrincipal(auth)).refusal
    })
  };
  return teamExportImportDeps;
}

export function buildFeedbackService({
  createFeedbackService, DATA_DIR, store, readFeedbackConfig, privateNames, engineOfBot, feedbackLogLines,
  serverLog, roomReadable, getLeafHost, readToolSpans, releaseVersion, languageOfPerson,
}: Record<string, any>) {
  // retired here.
  const feedbackService = createFeedbackService({
    dataDir: DATA_DIR,
    store,
    config: () => readFeedbackConfig(DATA_DIR),
    names: privateNames,
    engine: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return {};
      const { driver } = engineOfBot(bot);
      return { ...(driver ? { engine: driver } : {}), ...(bot.modelSelection?.model ? { model: bot.modelSelection.model } : {}) };
    },
    serverLines: (person) => feedbackLogLines(serverLog, person, (id, viewer, probe) => roomReadable(getLeafHost(), id, viewer, probe)),
    spans: () => readToolSpans(DATA_DIR, { from: new Date(Date.now() - 15 * 60_000), to: new Date() })
      .slice(-20).map((span) => ({ name: span.toolName ? `${span.name} ${span.toolName}` : span.name, ms: span.endMs - span.startMs, ok: span.ok })),
    serverVersion: () => releaseVersion(),
    language: (person) => languageOfPerson(person),
  });
  return feedbackService;
}
