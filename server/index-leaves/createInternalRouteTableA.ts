// @ts-nocheck
/** InternalRouteTable A. Pure move from server/index.ts (#5799). */
export type Host = Record<string, any>;

export function createInternalRouteTableA(getHost: () => Host): any {
  const host = getHost();
  return [
    ...internalRouteTableA0(host),
    ...internalRouteTableA1(host),
    ...internalRouteTableA2(host),
  ];
}

function internalRouteTableA0(host: Host): any[] {
  return [
host.createAgentSessionRoutes({
    bridges: host.desktopBridges, shared: (capability) => host.lendingEnabled() ? { bridge: host.sharedComputers, person: host.sharedComputerPrincipal(capability as InternalCapability) } : null,
    person: (capability) => {
      const bot = host.store.bot(capability.botId);
      const speaker = host.remoteSessionSpeaker(capability.threadId);
      return bot && speaker && bot.computer !== "off" && host.managedPolicy.summary()?.computers.thisComputer !== false && host.samePerson(speaker, host.effectiveBotOwner(bot)) ? speaker : undefined;
    },
    local: (person) => host.IDENTITY.kind !== "perspicax" && host.samePerson(person, host.localPrincipalId()) ? host.agentSessionEndpoint() : null,
    hold: host.holdConnectorCall,
    active: (capability) => host.internalCapabilityIsActive(capability as InternalCapability),
  }),
  // recall_topic (server/routes/recall-topic-internal.ts, server/streams/single-stream.ts)
  host.createRecallTopicInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    topics: (capability) => {
      const bot = host.store.bot(capability.botId);
      const source = host.store.taskByThread(capability.botId, capability.threadId);
      if (!bot || capability.depth !== 0 || !source || source.streamSegment !== true || !host.isStreamSegment(source)) return null;
      return host.streamCandidates(bot, capability.threadId)
        .sort((a, b) => host.segmentStamp(b) - host.segmentStamp(a))
        .map((task) => ({ id: task.threadId, title: task.title, createdAt: task.createdAt, lastAt: host.segmentStamp(task) }));
    },
    page: (capability, topicId, before) => {
      const bot = host.store.bot(capability.botId)!;
      const userName = host.botUserName(bot);
      const page = host.recallTopicPage(host.segmentHistory(bot, topicId).entries, (entry) => (entry.role === "user" ? userName : bot.name), before);
      return { ...page, text: host.redactSecretsInText(page.text) };
    },
    noteCarried: (capability, topicIds) => host.store.noteCarriedThreads(capability.botId, capability.threadId, topicIds)
  }),
  // skills_find (#2613, server/routes/skills-find-internal.ts): the marketplaces
  // this bot's person sees, read only
  host.createSkillsFindInternalRoutes({
    listings: (botId) => {
      const bot = host.store.bot(botId);
      if (!bot) return [];
      const viewer: MarketplaceViewer = host.IDENTITY.kind !== "perspicax" ? { seesAll: true } : { principal: host.effectiveBotOwner(bot) };
      return host.botPlugins.listMarketplaces(botId, viewer);
    },
  }),
  // route_message (server/routes/route-message-internal.ts, server/busy-routing.ts)
  host.createRouteMessageInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    route: (input) => host.routeSteeredMessage(input)
  }),
  // place_phone_call (business/server/outbound/outbound-wiring.ts)
  host.outbound.internalRoutes({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    principalForThread: host.vaultPrincipalForThread,
    inRoom: (threadId) => Boolean(host.store.groupByThread(threadId))
  }),
  // phone_line_contact (#2194): allowlisted SMS persona in the person's Sagax profile
  host.createPhoneLineContactInternalRoute({
    store: host.phoneLineContacts,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    principalForThread: host.vaultPrincipalForThread,
  }),
  // request_login and vault_http_request (server/routes/credential-vault-internal.ts)
  host.createCredentialVaultInternalRoutes({
    vault: host.credentialVault,
    principalForThread: host.vaultPrincipalForThread,
    readOnePassword: (threadId) => host.onePasswordReaderFor(threadId),
    // #4980 lot 3 (D-20261216-006): the delivery a card gives, for a secret the
    // vault hands back to a bot that asks it by the name it was saved under.
    give: ({ botId, threadId, key, label, value, delivery }) =>
      host.customSecretVault.storeByName({ botId, threadId }, key, label, value, delivery, { host: host.workspaceDir(botId), shown: host.workspaceDir(botId) }),
    botOwner: (botId) => {
      if (host.IDENTITY.kind !== "perspicax") return null;
      const bot = host.store.bot(botId);
      return bot ? host.effectiveBotOwner(bot).trim().toLowerCase() || null : null;
    },
    endPersonSignIn: async (botId, threadId) => {
      const session = await host.personBrowserSession(botId, threadId);
      if (session) host.browserRuntime.endPersonSignIn(session);
    },
    botName: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      return owner ? owner.bot.name : null;
    },
    postCard: (botId, threadId, secret) => {
      const owner = host.connectorThread(botId, threadId);
      const bot = owner?.bot;
      const message = host.store.appendMessage(threadId, {
        role: "bot",
        kind: "secret",
        text: `${secret.label}: allow a saved login from Sagax on your phone or computer. It is never added to chat.`,
        ...(owner?.group && bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        secret
      });
      // A newer request from this bot replaces its still-pending login cards here.
      for (const prior of host.store.activePath(threadId)) {
        if (prior.id === message.id || prior.secret?.target !== host.VAULT_LOGIN_TARGET) continue;
        if (prior.secret.provided || prior.secret.dismissed || prior.secret.superseded) continue;
        if (owner?.group && prior.from?.botId !== botId) continue;
        host.store.patchMessage(threadId, prior.id, { secret: { ...prior.secret, superseded: true } });
      }
      return message.id;
    }
  }),
  host.createPerspicaxClaimsInternalRoutes({ perspicaxMcp: () => host.perspicaxMcp, review: host.perspicaxNativeReview }),
  // sagax_settings (server/routes/settings-actions-internal.ts)
  host.createSettingsActionsInternalRoutes({
    speaking: (botId, threadId) => {
      const bot = host.store.projectBotForTask(botId, threadId) ?? host.store.bot(botId);
      return { name: bot?.name ?? "Bot", color: bot?.color ?? "#888888" };
    },
    handle: async (input) => (await host.temporaryAgentSetting(input)) ?? host.settingsActions().handle(input)
  }),
  // sagax_approvals (server/routes/primary-approvals-internal.ts)
  host.createPrimaryApprovalsInternalRoutes({ handle: (input) => host.primaryApprovals().handle(input) }),
  // sagax_web_search and start_research: one search step, the person's own
  // key behind one address refusal (server/index-leaves/personSearchRoutes.ts)
  ...host.personSearchRoutes.internal,
  host.createSendMemeInternalRoutes({
    config: (capability) => {
      const scope = host.memeScopeForThread(capability.threadId);
      return scope ? host.memeStore.config(scope) : null;
    },
    memeRepliesEnabled: (capability) => {
      const bot = host.botForThread(capability.botId, capability.threadId) ?? host.store.bot(capability.botId);
      return host.memeRepliesEnabled(bot);
    },
    appendMeme: (capability, attachment, caption) => {
      const from = host.store.bot(capability.botId);
      const source = host.connectorThread(capability.botId, capability.threadId);
      if (!from || !source) return;
      host.store.appendMessage(capability.threadId, {
        role: "bot",
        kind: "text",
        text: caption ?? "",
        attachments: [attachment],
        ...(source.group ? { from: { botId: from.id, name: from.name, color: from.color } } : {}),
      });
    },
  }),
  host.createShapeAvatarGenerateInternalRoutes({ generate: host.shapeAvatarGenerator }),
  host.createVideoInternalRoutes({
    jobs: () => host.videoGenerations,
    scope: (capability) => {
      if (!host.connectorThread(capability.botId, capability.threadId)) return null;
      const principalId = host.turnMediaPrincipal(capability.threadId) ?? (host.IDENTITY.kind !== "perspicax" ? host.localPrincipalId() ?? "solo" : null);
      return principalId ? { botId: capability.botId, threadId: capability.threadId, principalId } : null;
    },
    active: (capability) => [...host.internalCapabilities.values()].some(current => current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation && host.internalCapabilityIsActive(current)),
    requestKey: (capability) => {
      const request = host.directRequestOwners.get(capability.threadId);
      if (request?.messageId) return request.messageId;
      const run = host.routines?.activeBotRunForBot(capability.botId);
      if (run?.threadId === capability.threadId) return run.id;
      return host.videoInputMessage(capability)?.id ?? capability.generation;
    },
    image: async (capability, reference) => {
      const message = host.videoInputMessage(capability);
      const candidates = [
        ...(message?.attachments?.filter(item => item.kind === "image").map(item => item.path) ?? []),
        ...host.messageAttachmentTags(message?.text ?? "").filter(item => item.kind === "image").map(item => item.path),
      ];
      const path = candidates.find(path => path === reference || `/api/attachments/${host.basename(path)}` === reference);
      if (!path || host.dirname(path) !== host.ATTACHMENTS_DIR) throw new host.VideoJobError("image must identify an image already attached in the current person's message.", 400);
      const image = host.readAttachment(host.basename(path));
      if (!image || !["image/png", "image/jpeg", "image/webp"].includes(image.mime)) throw new host.VideoJobError("The attached image is unavailable or is not PNG, JPEG or WebP.", 400);
      return `data:${image.mime};base64,${image.bytes.toString("base64")}`;
    }
  }),
  host.imageRoute,
  host.createProgressInternalRoutes(host.store), // progress_update: wiring in its module
  host.createOpenApiInternalRoutes(host.personalRoutes.openApi),
  // sagax_help (server/routes/self-knowledge-internal.ts)
  host.createSelfKnowledgeInternalRoutes({
    index: host.bundledKnowledgeIndex,
    context: (threadId) => {
      const organization = host.IDENTITY.kind === "perspicax";
      const speaker = host.turnSpeakerPrincipals.get(threadId);
      const person = speaker ? host.principals.byId(speaker) : null;
      const role = !organization || !person ? null : person.local === true || person.orgRole === "admin" ? "admin" as const : "member" as const;
      return { organization, role, perspicaxTools: organization && Boolean(speaker), release: host.releaseVersion() };
    }
  }),
  host.createPerspicaxToolInternalRoutes({
    tools: host.PERSPICAX_TOOL_NAMES,
    perspicaxMcp: () => host.perspicaxMcp,
    review: host.perspicaxNativeReview,
    confidential: host.confidentialPerspicaxRefusal,
    // remote_support_*: who opened it, written into the support folder
    owner: (capability) => {
      const principalId = host.perspicaxMcp?.turnPrincipal(capability.threadId, capability.generation, capability.botId) || host.remoteSessionSpeaker(capability.threadId);
      return principalId ? { principalId: principalId.trim().toLowerCase(), botId: capability.botId } : null;
    },
    // status/close: the support folder must name this very owner, checked
    // before Perspicax is called (server/remote-support/remote-session-probe.ts). A folder
    // with no recorded owner (or none at all) is refused to everyone: nobody
    // status- or close- es a session no one is known to own.
    ownsSupportCode: (code, owner) => {
      const folder = host.supportFolderOwner(host.REMOTE_SUPPORT_DIR, code);
      if (!folder || !folder.principalId || !folder.botId) return false;
      return Boolean(owner) && folder.principalId === owner!.principalId.trim().toLowerCase() && folder.botId === owner!.botId;
    },
    // remote_support_open on an enrolled host: the person's bot access (#2723)
    hostAccess: (capability, owner, hostId) => owner
      ? host.remoteHostBotGate({ botId: capability.botId, threadId: capability.threadId, principalId: owner.principalId, hostId })
      : Promise.resolve(null)
  }),
  host.createMcpAuditInternalRoutes({ append: (row) => host.appendAdminAction(host.DATA_DIR, { ...row, actor: { kind: "loopback" } }), confidential: (threadId) => host.store.isConfidentialThread(threadId) }),
  host.createRoutineRunInternalRoutes<Routine, RoutineRun>({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    routines: () => host.routines?.listRoutines() ?? [],
    speaker: (threadId) => host.safetyPrincipal(threadId).principalId,
    mayRunNow: host.speakerMayRunRoutineNow,
    check: (routine) => host.routines!.checkReadiness(routine),
    // #1996, #7933: cited paths are looked for where the routine will run; a place it cannot read says why.
    missingPaths: host.createRoutineCitedPathWarnings(host.getLeafHost),
    inFlight: host.routineRunInFlight,
    inFlightRun: host.routineInFlightRun,
    // #4201: only a turn the person started with their own words
    personTurn: (threadId) => host.turnStartFor(threadId) === "person",
    observed: (threadId, run) => host.investigationTurns.verifying(threadId, run),
    runNow: (routineId, startedBy, threadId) => {
      const investigation = host.investigationTurns.context(threadId);
      return host.routines?.runNow(routineId, undefined, startedBy, investigation?.routineId === routineId ? investigation.id : undefined);
    },
    standing: (runId) => host.routines?.runStanding(runId) ?? null,
    describe: (routine, run) => host.routineRunReceiptFacts(routine, run),
    audit: (routine, run, principalId) => host.auditRoutineRunNowBy(principalId ? { kind: "person", principalId, via: "sagax" } : { kind: "worker" }, routine, run)
  }),
  // event_subscriptions (#2700): the bot's own outbound event subscriptions
  host.createEventSubscriptionsInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: (threadId) => host.safetyPrincipal(threadId).principalId,
    botOwner: (botId) => {
      const bot = host.store.bot(botId);
      return bot ? host.effectiveBotOwner(bot) || undefined : undefined;
    },
    routine: host.subscriptionRoutine,
    store: host.botEventSubscriptions,
    checkDestination: host.botEventDestinationCheck
  }),
  // list_terminal_resources and offer_shell_terminal (server/routes/terminal-internal.ts)
  host.terminalFeature.internalRoute,
  // publish_remote_session (server/routes/remote-sessions.ts)
  host.createRemoteSessionInternalRoutes({
    sessions: host.remoteSessions,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: host.remoteSessionSpeaker
  }),
  // host_computer (server/routes/host-computers.ts, #2726)
  host.createHostComputerInternalRoutes({
    router: host.hostComputers,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: host.remoteSessionSpeaker
  }),
  // resource_usage (server/routes/resource-usage.ts)
  host.resourceUsage.internalRoute,
  // connectors (server/routes/internal-connectors.ts, #3347): the turn's
  // connector principal from the capability, never the arguments
  host.createConnectorsInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    principal: host.connectorsTurnPrincipal,
    confined: (threadId) => host.cloudGuestDriven(threadId) || host.botmailConfined(threadId),
    accounts: (principalId) => host.connectorRegistry.accounts(principalId),
    callable: (provider) => host.connectorHub.callable(provider)
  }),
  // call_connector (#3348): a held request on the calling turn, then the
  // provider's host; the same person as connectors
  host.createCallConnectorInternalRoute({
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    principal: host.connectorsTurnPrincipal,
    confined: (threadId) => host.cloudGuestDriven(threadId) || host.botmailConfined(threadId),
    accounts: (principalId) => host.connectorRegistry.accounts(principalId),
    hub: () => host.connectorHub,
    hold: host.holdConnectorCall,
    // #3350: the host found the account's sign-in missing or expired: the
    // same Connect card as open_connector_setup's, for that person only
    signInCard: ({ botId, threadId, principalId, account }) => {
      const owner = host.connectorThread(botId, threadId);
      const instanceId = host.folderInstance(account.driver, account.instanceId);
      const engine = instanceId ? host.registry.instances().find((candidate) => candidate.instanceId === instanceId) : undefined;
      if (!owner || !engine) return false;
      const name = host.engineDisplayName(engine);
      host.store.appendMessage(threadId, {
        role: "bot",
        kind: "access",
        text: `${owner.bot.name} asks you to sign in to ${name} again to use ${account.label} connectors. Open Settings > Providers > Models to sign in.`,
        ...(owner.group ? { from: { botId: owner.bot.id, name: owner.bot.name, color: owner.bot.color } } : {}),
        access: { reason: "sign_in", engine: name, instanceId: engine.instanceId, botId: owner.bot.id, botName: owner.bot.name, ownerPrincipalId: principalId, payerPrincipalId: principalId }
      });
      return true;
    },
    // #3357: the host's model round, on the calling thread
    ran: host.connectorCallRan,
    // #5140: a file the host's own Claude saved on this server lands in the
    // person's place (an organization server; solo is their own computer)
    ...(host.IDENTITY.kind === "perspicax" ? { connectorFilePlaces: (capability: InternalCapabilityView) => host.personPlaces.placesForTurn(capability) } : {})
  }),
  // open_connector_setup (server/routes/connector-setup.ts)
  host.createConnectorSetupInternalRoutes({
    ...host.connectorSetupStore(),
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    principal: (_botId, threadId) => host.connectorSetupSpeaker(threadId),
    context: host.connectorSetupContext,
    post: ({ botId, threadId, view, text }) => {
      const bot = host.store.bot(botId);
      host.store.appendMessage(threadId, { role: "bot", kind: "text", text, ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}), connectorSetup: view });
    },
    // 2026-10-29: no account of the person's own to attach the connector to,
    // and Claude takes a personal sign-in here: the same "Connect Claude"
    // card as sagax_settings' sign-in (#1545), posted for that person only
    signIn: (botId, threadId, principalId) => {
      if (host.IDENTITY.kind !== "perspicax" || !host.engineLogins) return null;
      const owner = host.connectorThread(botId, threadId);
      if (!owner) return null;
      const claude = host.registry.instances().find((candidate) => candidate.enabled && candidate.driverKind === "claudeAgent" && !host.keyOnlyInstance(candidate.instanceId) && host.engineInstalled(candidate.instanceId));
      // #2384: any of the person's Claude accounts is enough
      if (!claude || host.engineLogins.signedInAny(principalId, "claudeAgent")) return null;
      const name = host.engineDisplayName(claude);
      host.store.appendMessage(threadId, {
        role: "bot",
        kind: "access",
        text: `${owner.bot.name} asks you to sign in to ${name}. Open Settings > Providers > Models to sign in.`,
        ...(owner.group ? { from: { botId: owner.bot.id, name: owner.bot.name, color: owner.bot.color } } : {}),
        access: { reason: "sign_in", engine: name, instanceId: claude.instanceId, botId: owner.bot.id, botName: owner.bot.name, ownerPrincipalId: principalId, payerPrincipalId: principalId }
      });
      return { engine: name };
    }
  }),
  // claude_artifact: claude.ai artifacts through the speaker's own account (#2018)
  host.createClaudeArtifactInternalRoutes({
    call: (principalId, tool, input, page) => host.personClaudeArtifactCall(principalId, tool, input, page),
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: (threadId) => host.safetyPrincipal(threadId).principalId ?? (host.IDENTITY.kind === "solo" ? host.localPrincipalId() : undefined),
    workspaceFile: (botId, file, threadId) => host.claudeArtifactWorkspaceFile(botId, file, threadId)
  }),
  // save_artifact, update_artifact, list_artifacts, delete_artifact (server/routes/artifacts.ts)
  host.createArtifactInternalRoutes({
    artifacts: () => host.artifactStore,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: (threadId) => host.safetyPrincipal(threadId).principalId,
    // list_pages, delete_page (server/routes/page-list-tools.ts): this conversation's person, null on a one-person server
    pages: host.publishedPages,
    person: (botId, threadId) => host.IDENTITY.kind !== "perspicax" ? null : host.safetyPrincipal(threadId).principalId ?? (host.store.bot(botId) ? host.pageOwnerFor(host.store.taskByThread(botId, threadId), host.effectiveBotOwner(host.store.bot(botId)!)) : undefined),
    chat: {
      messagesFor: (threadId) => host.store.messagesFor(threadId),
      appendMessage: (threadId, message) => host.store.appendMessage(threadId, message),
      patchMessage: (threadId, messageId, patch) => host.store.patchMessage(threadId, messageId, patch),
    },
  }),
  host.createBotTaskInternalRoutes({
    tasks: () => host.botTaskStore,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    speaker: (threadId) => host.safetyPrincipal(threadId).principalId
  })
  ];
}

function internalRouteTableA1(host: Host): any[] {
  return [
// propose_proactive (server/routes/proactive-ask.ts, #3431)
  host.createProactiveAskInternalRoutes({
    turn: (capability) => {
      const bot = host.store.bot(capability.botId);
      if (!bot) return { refused: "Unknown bot: no card." };
      const refused = host.askTurnRefusal(host.proactiveAskTurnFacts(bot, capability.threadId, capability.depth ?? 0));
      if (refused) return { refused };
      // the owner's own message of this turn (never a tool result's words)
      const gate = host.primaryTurnGate(bot.id, capability.threadId, capability.generation, "cards");
      if ("status" in gate) return { refused: `${gate.error} No card.` };
      const person = (host.effectiveBotOwner(bot) || "").trim().toLowerCase();
      if (!person || !host.watchCarrierOf(person, bot.id)) return { refused: "This bot cannot carry a watch for its person (not theirs, hidden or temporary): no card." };
      return { person, message: gate.message.text };
    },
    ask: () => host.proactiveAsk,
    learn: (person, botId, facts) => {
      const bot = host.store.bot(botId);
      const owner = host.personAboutMe.ofBot(person);
      return bot && owner ? host.personAboutMe.learn(owner, { botId: bot.id, botName: bot.name }, facts, host.memoryDate()) : 0;
    }
  }),
  // phone_tool (server/routes/phone-tools.ts)
  host.createPhoneToolInternalRoutes({
    broker: () => host.phoneTools,
    turn: (capability) => {
      const bot = host.store.bot(capability.botId);
      if (!bot) return { error: "unknown bot" };
      const turn = host.phoneToolTurn({
        ownsThread: Boolean(host.connectorThread(capability.botId, capability.threadId)),
        inRoom: Boolean(host.store.groupByThread(capability.threadId)),
        depth: capability.depth ?? 0,
        speakerOrigin: host.turnSpeakers.get(capability.threadId)?.origin,
        speakerPrincipal: host.turnSpeakerPrincipals.get(capability.threadId),
        ownTurn: host.speakerOwnWordsTurn(bot, capability.threadId),
        tainted: host.phoneToolTaintedThreads.has(capability.threadId)
      });
      return "error" in turn ? turn : { person: turn.person, botName: bot.name };
    }
  }),
  // join_meeting (server/routes/meeting-internal.ts)
  host.createMeetingInternalRoutes({
    meetings: () => host.meetingService,
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    isDirect: (botId, threadId) => Boolean(host.store.taskByThread(botId, threadId)) && !host.store.groupByThread(threadId),
    enabled: () => host.meetingNotetakerEnabled(host.cfg)
  }),
  // #1388 wave 0b: empty INTERNAL_ROUTES anchors in original handleRequest order
  // (first path of each slice). Each worker replaces only its own line with
  // createXRoutes({...}).
  host.createInternalMemoryRoutes({
    bot: (id) => host.store.bot(id) ?? undefined,
    botByThread: (threadId) => host.store.botByThread(threadId),
    groupByThread: (threadId) => host.store.groupByThread(threadId),
    taskByThread: (botId, threadId) => host.store.taskByThread(botId, threadId),
    isConfidentialThread: (threadId) => host.store.isConfidentialThread(threadId),
    ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
    requireActive: (capability) => {
      const live = [...host.internalCapabilities.values()].find((current) =>
        current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation);
      if (!live || !host.internalCapabilityIsActive(live)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    ingestHook: (capability, body) => host.ingestEngineHook(capability as InternalCapability, body),
    saveToolResult: (capability, text, truncated) => host.toolResults.save(capability, text, truncated),
    readToolResult: (capability, id, offset) => host.toolResults.read(capability, id, offset),
    queryToolResult: (capability, id, expression, offset) => host.toolResults.query(capability, id, expression, offset),
    checkWidget: (turnKey, body) => host.checkWidgetForTurn(host.widgetRenderer, host.widgetCheckAttempts, turnKey, body),
    createCard: ({ bot, threadId, body, authored, proposePage }) => {
      const confidential = host.store.isConfidentialThread(threadId);
      const owning = host.store.botByThread(threadId) ?? bot;
      const person = host.IDENTITY.kind === "perspicax"
        ? host.pageOwnerFor(host.store.taskByThread(owning.id, threadId), host.effectiveBotOwner(owning))
        : host.localPrincipalId();
      const claude = person ? host.claudeAccountForPrincipal(person) : { unavailable: "no_engine" as const };
      const claudeOk = !("unavailable" in claude);
      const defaultId = typeof owning.pageTargetDefault === "string" ? owning.pageTargetDefault : null;
      // #4219: a keyed or addressed ask_choice card of a room is a real
      // question card there; a routine run whose source is a room raises
      // it in that room
      const ask = body && typeof body === "object" && (body as { tool?: unknown }).tool === host.ASK_CHOICE_TOOL ? body as Record<string, unknown> : null;
      const investigated = ask && host.investigationTurns.question(bot.id, threadId, ask);
      if (investigated) return investigated;
      const keyedAsk = Boolean(ask && ((typeof ask.key === "string" && ask.key.trim()) || (typeof ask.to === "string" && ask.to.trim())));
      const runRoom = keyedAsk ? host.routineRunRoom(threadId, bot.id) : null;
      // #4238: an ask_choice in a teammate's exchange is for the person: it
      // goes to their own conversation with this bot, keyed, holding nothing
      const peerHome = ask && !runRoom && !host.store.groupByThread(threadId) && host.relayViaOf(owning.id, threadId) === "teammate"
        ? host.personAttentionDeps.conversation(owning, threadId) : undefined;
      const personThread = peerHome && peerHome !== threadId ? peerHome : null;
      // #4241: the turn of a message left at the line's public reception:
      // its card takes the same keyed form, under the message's key
      const reception = ask && !runRoom && !personThread ? host.publicReception.active(threadId) : null;
      if (reception && ask && !(typeof ask.key === "string" && ask.key.trim())) body = { ...ask, key: reception.key };
      // its tell is said in the bot's reply, like anywhere else; its card
      // is recorded so the turn's end knows the person was asked
      const receptionOutcome = reception && ask ? host.receptionAskOutcome(ask, {
        record: (item: Parameters<PeerOutcomeLedger["record"]>[1]) => host.peerOutcomeLedger.record(threadId, item),
        answered: (key: string) => host.answeredItemCard(owning, threadId, key),
      }) : undefined;
      const cardThread = runRoom ?? personThread ?? threadId;
      const cardRoom = host.store.groupByThread(cardThread);
      const room = cardRoom && !cardRoom.dm && !cardRoom.peopleDm ? { people: host.roomPeopleOf(cardRoom), name: cardRoom.name, ...(runRoom ? { fromRun: true } : {}) } : undefined;
      // #4490: a form or a checklist is always a real question card: its rows
      // are answered on it, which a passive card cannot carry
      const formAsk = Boolean(ask && (ask.questions !== undefined || ask.items !== undefined));
      const raises = host.harnessQuestionThread(cardThread) || Boolean(room && keyedAsk) || Boolean(personThread) || Boolean(reception) || formAsk;
      const posted = host.createAgentCard({
        store: host.store, bot, threadId: cardThread,
        requestMessageId: cardThread === threadId ? host.directRequestOwners.get(threadId)?.messageId : undefined,
        input: host.askChoiceProseLinked(body, (text) => host.recordLinksInReply(text, threadId, bot)),
        routineSchedule: (id) => host.routineScheduleForChat(id, owning, person, cardRoom?.id),
        // a card raised in the run's room is not the run's own line
        // (#4238: nor one raised in the person's conversation)
        ...(runRoom || personThread ? {} : { authored }),
        ...(personThread ? { peerOutcome: {
          record: (item: Parameters<PeerOutcomeLedger["record"]>[1]) => host.peerOutcomeLedger.record(threadId, item),
          // #4233's answered handling: an item the person answered stands
          answered: (key: string) => host.answeredItemCard(owning, personThread, key),
        } } : receptionOutcome ? { peerOutcome: receptionOutcome } : {}),
        ...(room ? { room, notifyAddressee: host.notifyRoomAskAddressee } : {}),
        // #4233: a repeating routine's run: ask_choice holds nothing by default
        ...(host.routines?.asksHoldNothing(threadId) ? { repeatingRun: true } : {}),
        // #4250 (S7): a run's keyed card learns from the person's answers
        ...(() => { const learning = room ? undefined : host.routineAnswerLearning(threadId); return learning ? { answerLearning: learning } : {}; })(),
        proposePage: proposePage as Parameters<typeof createAgentCard>[0]["proposePage"],
        codeChangeScope: () => host.codeChangeScopeForTurn(owning, threadId), publishRuntime: (event) => host.broadcast({ kind: "runtime", event }),
        // #1905: a may-I ask_choice under Full access is answered, not drawn
        approvalLevel: host.sourceApprovalMode(bot.id, threadId),
        personLanguage: host.languageOfPerson(person ?? undefined),
        // 2026-11-03: where nobody watches, a real question card (raiseHarnessQuestion)
        ...(raises ? { raiseQuestion: (choice: HarnessChoice) => host.raiseHarnessQuestion(cardThread, room ? { ...choice, askerBotId: bot.id } : choice) } : {}),
        // #4205: an ask_choice key spans this bot's conversations with the
        // same person (a routine's every run), never another person's
        askKeys: host.askKeysFor(owning, threadId, cardThread),
        // #2048: publish-target availability for this bot, engine and person
        pageTargetContext: {
          defaultId,
          availability: {
            pages: !confidential,
            claudeArtifacts: claudeOk,
            ...(claudeOk ? {} : {
              claudeReason: "unavailable" in claude && claude.unavailable === "not_signed_in"
                ? "Claude is not signed in for this person."
                : "Claude artifacts are not available for this person.",
            }),
          },
        },
      });
      // #4219: a card the run drew in its source room dies with the run
      if (runRoom && posted.ok && posted.messageId) host.routines?.recordRoomCard(threadId, { threadId: runRoom, messageId: posted.messageId });
      // #4233: a keyed ask that replaced its pending card in an earlier
      // run's conversation was drawn on this turn all the same
      if (posted.ok && "replaced" in posted && posted.replaced) host.noteAskReplaced(threadId);
      // #3514: the turn that posted a waiting card ends at its safe point
      // when its engine cannot take the answer live
      // #4205: the tool result then says this turn ends here (no other card
      // can follow in it unless raised with wait false)
      if (host.postedCardWaits(body && typeof body === "object" ? (body as { tool?: unknown }).tool : undefined, posted) && posted.ok
        && host.cardPosted(host.cardTurnHandoffDeps(), owning.id, threadId, posted.messageId) === "cut") return { ...posted, turnEnds: true as const };
      return posted;
    },
    authored: (threadId, generation, messageId) => host.handoffs.authored(threadId, generation, messageId),
    proposePublishedPage: (input) => host.publishedPages.propose({
      ...input,
      kind: input.kind as Parameters<typeof publishedPages.propose>[0]["kind"]
    }),
    pagesLinkSharing: () => host.publishedPages.policy().linkSharing,
    validatePageActions: host.validatePageActions(() => host.perspicaxMcp),
    getPage: (id) => host.publishedPages.get(id),
    getPageByAddress: (address) => host.publishedPages.open(address)?.page,
    pageOrigin: host.publishedPageOrigin,
    pageRecords: (body, caller) => host.pageRecordHost(host.publishedPages, host.pageStore, host.pageLive)(body, caller),
    pageSource: (pageId, n, range) => host.publishedPages.source(pageId, n, range),
    replyPage: (pageId, threadId, input) => host.publishedPages.reply(pageId, threadId, input),
    resolvePageThread: (pageId, threadId, input) => host.publishedPages.resolveThread(pageId, threadId, input),
    markBotRead: (pageId) => host.publishedPages.markBotRead(pageId),
    pageChanged: (pageId) => host.pageLive.changed(pageId),
    pageThreadName: host.pageThreadName,
    isPerspicax: () => host.IDENTITY.kind === "perspicax",
    botOwner: (bot) => host.effectiveBotOwner(bot),
    groupMemoryWritable: host.groupMemoryWritable,
    memorySource: (botId, threadId) => host.memorySourceLabel({
      room: host.store.groupByThread(threadId),
      task: host.store.taskByThread(botId, threadId),
      threadId
    }),
    voiceCallActive: (threadId) => Boolean(host.voiceCalls.active(threadId)),
    botReaction: host.botReaction,
    recordPlacedReaction: (threadId, botId, info) => { host.placedBotReactions.set(`${threadId}:${botId}`, info); },
    setReplyNotify: (threadId, alert, fyi) => { if (alert) host.silentReplyThreads.delete(threadId); else host.silentReplyThreads.add(threadId); if (fyi) host.fyiReplyThreads.add(threadId); else host.fyiReplyThreads.delete(threadId); },
    roomFeedsBot: host.roomFeedsBot,
    turnSpeaker: (threadId) => host.turnSpeakerPrincipals.get(threadId),
    threadPeople: (_botId, threadId) => host.conversationPeople(threadId),
    localPrincipalId: host.localPrincipalId,
    skillsLibraryEnabled: () => host.skillsLibraryEnabled(host.cfg),
    personalSkillInputs: host.personalSkillInputs,
    resolvedLibrarySkill: (bot, name) => {
      const skill = host.resolvedSkillFiles(bot.id, bot.assignedSkills).find((entry) => entry.name === name);
      return skill?.file ? { name: skill.name, file: skill.file } : null;
    },
    scopedPluginFolders: host.scopedPluginFolders,
    turnPluginFolders: host.turnPluginFolders,
    personalSkillsRoot: (person) => host.personalSkills.root(person),
    readWorkspaceText: (botId, path, offset, plugins, personalRoot, librarySkills) =>
      host.readWorkspaceText(botId, path, offset, plugins as Parameters<typeof readWorkspaceText>[3], personalRoot, librarySkills),
    updateGroupMemory: (groupId, update, opts) => host.updateGroupMemory(groupId, update as never, opts),
    updateMemory: (botId, update, opts) => {
      const result = host.updateMemory(botId, update as never, opts);
      // #4461: tool writes skip the journal; mirror MEMORY.md when the write lands
      if (result.ok) host.consoleMemoryMirror.onBotMemoryWritten(botId, "MEMORY.md");
      return result;
    },
    appendMemoryLog: (botId, text, opts) => host.appendMemoryLog(botId, text as string, opts),
    updateRules: (botId, update, opts) => host.updateRules(botId, update as never, opts),
    updateDoc: (botId, update, opts) => host.updateDoc(botId, update as never, opts),
    searchDocs: (botId, q, limit) => host.searchDocFiles(botId, q, limit),
    markWorkspaceUse: host.markWorkspaceUse,
    // #4439: the bot saves it itself, into the memory its person may write
    saveTeamMemory: (section, entry, meta) => {
      const owner = meta.botId ? host.effectiveBotOwner(host.store.bot(meta.botId) ?? {}) : undefined;
      const saved = host.teamMemory.save(host.teamMemoryKeyFor(section, owner), entry, meta);
      // #4461: person-scoped team memory appears in the console for its owner
      if (owner) host.consoleMemoryMirror.onTeamEntrySaved(owner, saved.entry);
      return saved;
    },
    appendDecision: (row) => host.appendDecision(host.DATA_DIR, row as never),
    teamMemoryPersonScoped: host.teamMemoryPersonScoped,
  })
  ];
}

function internalRouteTableA2(host: Host): any[] {
  return [
host.createInternalEnvironmentsRoutes({
    bot: (id) => host.store.bot(id) ?? undefined,
    projectBotForTask: (botId, threadId) => host.store.projectBotForTask(botId, threadId),
    isConfidentialThread: (threadId) => host.store.isConfidentialThread(threadId),
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    isActive: (capability) => host.internalCapabilityIsActive(capability as InternalCapability),
    isPerspicax: () => host.IDENTITY.kind === "perspicax",
    lendingEnabled: () => host.lendingEnabled(),
    identityKind: () => host.IDENTITY.kind,
    platform: () => process.platform,
    dataDir: () => host.DATA_DIR,
    localPrincipalId: host.localPrincipalId,
    computerSelection: (threadId) => host.computerSelectionTurns.get(threadId),
    selectionStillCurrent: (threadId, source) => host.computerSelectionTurns.get(threadId) === source,
    setComputerSelected: (threadId, botId, surface) => {
      const source = host.computerSelectionTurns.get(threadId);
      if (!source) return;
      source.selected = surface as typeof source.selected;
      const bot = host.store.bot(botId);
      source.previousSurface = bot?.threadId ? host.store.taskByThread(bot.id, bot.threadId)?.surface : undefined;
    },
    autoVmClaim: (threadId) => host.autoVmClaims.get(threadId),
    selectableComputers: (bot) => host.selectableComputers(bot as BotRecord),
    computerPreviewSurface: (bot, threadId) => host.computerPreviewSurface(bot as BotRecord, threadId),
    // #2726: the person's hosts this bot may use (bot computer, All bots or this bot)
    selectableHosts: async (botId, threadId) => {
      const principalId = host.remoteSessionSpeaker(threadId);
      if (!principalId) return [];
      const picked = host.hostComputerStore.botHost(principalId, botId);
      const { hosts } = await host.hostComputers.botHosts(principalId, botId);
      return hosts.map((routeHost) => ({ name: routeHost.name, os: routeHost.os, online: routeHost.online, shellOnly: routeHost.shellOnly, access: routeHost.access, current: routeHost.hostId === picked }));
    },
    selectHost: async (botId, threadId, name) => {
      const principalId = host.remoteSessionSpeaker(threadId);
      if (!principalId) return { ok: false as const, error: "No person speaks in this turn, so no host is theirs." };
      const out = await host.hostComputers.selectByBot(principalId, botId, name);
      return out.ok ? { ok: true as const, name: out.host.name, asked: out.asked } : { ok: false as const, error: out.error };
    },
    builtInBrowserEnabled: () => host.builtInBrowserEnabled(host.cfg),
    effectiveBrowserProfile: host.effectiveBrowserProfile,
    myChromeUnavailable: () => host.myChrome.unavailable(),
    myChromeNavigationRefusal: host.myChromeNavigationRefusal,
    browserNavigationRefusal: host.browserNavigationRefusal,
    browserIntegration: (botId, profile, threadId) => host.browserIntegration(botId, profile ?? undefined, undefined, threadId),
    currentBrowserSession: host.currentBrowserSession,
    vaultPrincipalForThread: host.vaultPrincipalForThread,
    fillBrowserCredentials: ({ principalId, botId, threadId, approvalMode }) => host.fillResolverFor(
      host.credentialVault,
      { principalId, botId, threadId },
      host.onePasswordReaderFor(threadId),
      (listing) => host.outbound.purchaseCard(listing),
      {
        autoApprove: () => {
          const current = host.store.bot(botId);
          if (!current || approvalMode() !== "full") return null;
          const keyed = host.securityKeys.required(host.IDENTITY.kind === "perspicax" ? principalId : host.localPrincipalId(), [host.SETTINGS_ACTION_CLASS["purchase.allow"]!]);
          return keyed.length ? null : "Full access";
        },
        onOrder: (listing, hours) => host.orderFollowUps.schedule({ principalId, purchaseId: listing.id, botId: listing.botId, threadId: listing.threadId }, hours)
      },
    ),
    claimTurnResource: (capability, resource) => host.claimTurnResource(capability as InternalCapability, resource),
    browserAgentRpc: (session, spec, method, params, beforeDispatch, credentials, turn) =>
      host.browserRuntime.agentRpc(session, spec as never, method as "tools/call" | "tools/list", params, beforeDispatch, credentials as never, turn),
    myChromeMemory: () => host.myChrome.memory,
    myChromeTakeNotes: (session) => host.myChrome.takeNotes(session),
    myChromeToolAllowed: (tool) => host.myChromeToolRefusal(tool) === null,
    runMyChromeTool: host.runMyChromeTool,
    confirmHeldCard: host.confirmHeldCard,
    sourceApprovalMode: host.sourceApprovalMode,
    myChromeHeldLevel: host.myChromeHeldLevel,
    myChromeLevelAnswered: host.myChromeLevelAnswered,
    userSandboxAvailable: () => Boolean(host.userSandbox),
    smallTalkTurn: (threadId) => host.smallTalkTurns.get(threadId),
    activePathLastUserId: (threadId) => host.store.activePath(threadId).findLast((message) => message.role === "user")?.id,
    stagePendingAttachments: host.stagePendingAttachments,
    syncGithubForTurn: host.syncGithubForTurn,
    syncPluginsForTurn: host.syncPluginsForTurn,
    sandboxControlHeld: (ownerId) => host.sandboxControlHolds.held(ownerId),
    autoComputerSelectionFor: (capability) => host.autoComputerSelectionFor(capability),
    autoComputerToolRefusal: host.autoComputerToolRefusal,
    handleUserSandboxMcp: host.handleUserSandboxMcp,
    saveToolResult: (capability, text, truncated) => host.toolResults.save(capability, text, truncated),
    commandVariablesFor: (botId, threadId, principalId) => host.commandVariablesFor(botId, threadId, principalId),
    withCommandVariables: host.withCommandVariables,
    sandboxBridgeEnv: (capability, ownerId) => host.sandboxBridgeTurnEnv(capability, ownerId),
    userSandboxExec: (ownerId, input, botId) => host.userSandbox!.exec(ownerId, input as never, botId),
    userSandboxOverQuota: async (ownerId, botId) => host.userSandbox!.workspaceOverQuota(ownerId, botId),
    sandboxBotFolder: host.sandboxBotFolder,
    serverBotRoots: (botId) => host.serverBotRoots(botId),
    serverCommandPaths: (botId, ownerId) => host.serverCommandPaths(botId, ownerId),
    sandboxTidy: async (ownerId, botId) => { await host.sandboxTidier?.ensure(ownerId, botId); },
    sandboxDiskWarning: (ownerId, folder) => host.workspaceDiskWarning(host.sandboxTidier?.disk(ownerId) ?? null, folder ?? undefined),
    enginePluginCommandRefusal: host.enginePluginCommandRefusal,
    misuseTextRefusal: host.misuseTextRefusal,
    misusePathRefusal: (pathValue, meta) => host.misusePathRefusal(pathValue, meta),
    misuseToolFrameText: host.misuseToolFrameText,
    misuseRefusal: (text, meta) => host.misuseRefusal(text, meta as never),
    safetyPrincipal: host.safetyPrincipal,
    misuseActor: host.misuseActor,
    safetyReviewer: host.safetyReviewer,
    // the routes' bridge to the review, which reads the turn's Full access
    // itself (setSafetyFullAccess); full-access: safety-review
    safetyToolHold: (input) => host.safetyToolHold(input as never),
    samePerson: host.samePerson,
    personalMcpServer: (person, name) => {
      try { return host.personConnections.servers(person)[name]; } catch { return undefined; }
    },
    scopedPluginMcp: (bot, person) => host.scopedPluginMcp(bot, person) as never,
    stdioRelay: (input) => host.stdioRelay.relay(input as never),
    // #5138: a file the person's own MCP server returns lands in their place
    connectorFilePlaces: (capability) => host.personPlaces.placesForTurn(capability),
    desktopConnected: (person) => host.desktopBridges.connected(person),
    handleDesktopBridgeMcp: host.handleDesktopBridgeMcp,
    // The turn's computer, or the desktop id a shell or file call named
    // (M-20261129-036). Offline answers "not connected" and never runs elsewhere.
    desktopBridgesRequest: (person, operation, active, onProgress, context) => {
      const pinned = context?.desktopId === undefined && context?.threadId ? host.turnWorkplaces.get(context.threadId)?.device : undefined;
      return host.desktopBridges.request(
        person, operation, active, onProgress,
        context?.desktopId ?? host.pinnedDesktopId(host.desktopBridges.deviceIdFor(person, pinned), pinned, host.DESKTOP_DEVICE_OFFLINE),
        context,
      );
    },
    deviceIdFor: (person, key) => host.desktopBridges.deviceIdFor(person, key),
    // Their computers, read each time a tool asks (2026-11-30, review of the
    // named-computer lot): one woken while the turn runs is connected again,
    // instead of staying refused as not connected until the turn ends.
    turnComputers: (threadId) => {
      const workplace = host.turnWorkplaces.get(threadId);
      if (!workplace) return [];
      const person = workplace.decision?.principal;
      const live = person ? host.turnComputersOf(host.desktopBridges.devices(person)) : [];
      return live.length ? live : workplace.computers ?? [];
    },
    setTurnWorkplaceDevice: (threadId, key) => {
      const workplace = host.turnWorkplaces.get(threadId);
      if (!workplace) return;
      workplace.device = key;
      if (workplace.auto) workplace.auto = { ...workplace.auto, device: key };
    },
    desktopBridgeMacApps: (person) => host.desktopBridges.current(person)?.capabilities.macApps === true,
    desktopBridgeMacAppsOn: (person) => host.desktopBridges.macAppsOn(person),
    desktopBridgeMacAppTools: (person) => host.desktopBridges.macAppTools(person),
    bridgeAuditRecord: (row) => host.bridgeAudit.record(row as never),
    broadcast: host.broadcast,
    turnWorkplace: (threadId) => host.turnWorkplaces.get(threadId) as never,
    setTurnWorkplaceAuto: (threadId, auto) => {
      const workplace = host.turnWorkplaces.get(threadId);
      if (workplace) workplace.auto = auto as never;
    },
    appendAdminAction: (row) => host.appendAdminAction(host.DATA_DIR, row as never),
    auditBotTarget: host.auditBotTarget,
    claimedBoatId: (capability) => host.claimedBoatId(capability as InternalCapability),
    computerCallGate: (capability, signal) => host.computerCallGate(capability as InternalCapability, signal) as never,
    cloudComputerRpc: (body, opts) => host.cloudComputerRpc(body as never, opts as never),
    cloudComputerCfg: () => host.cfg,
    messagesUseMessages: () => host.readMessagesSettings(host.DATA_DIR).useMessages,
    macAppEnabled: (app) => host.soloMacAppEnabled(app),
    runMacApp: (tool, args, context) => host.runMacAppCall(tool, args, context ?? {}),
    standingGrantsAllowed: host.standingGrantsAllowed,
    autoAnswerStepUp: (bot, threadId, input) => host.autoAnswerStepUp(bot as BotRecord, threadId, input),
    handleMessagesMcp: host.handleMessagesMcp,
    appendMessage: (threadId, message) => host.store.appendMessage(threadId, message as never),
    reportCopyProgress: (threadId, filePath) => {
      const patch = host.copyProgressPatch(host.store.messagesFor(threadId), filePath);
      if (patch) host.store.patchMessage(threadId, patch.id, { tool: patch.tool as never });
    },
    bindImessageMessage: host.bindImessageMessage,
    keptCardRule: (bot, threadId, candidate) => host.keptCardRule(bot as unknown as BotRecord, threadId, candidate),
    workspaceDir: host.workspaceDir,
    closedProjectsForThread: (botId, threadId, readers) => host.closedProjectsForThread(botId, threadId, [...readers, host.turnSpeakerPrincipals.get(threadId)]),
    taskWorkspacesDir: () => host.TASK_WORKSPACES_DIR,
    sharedComputerPrincipal: (capability) => host.sharedComputerPrincipal(capability as InternalCapability),
    userComputerSpeaking: (principal, capability) => host.userComputerSpeaking(principal, capability),
    userComputersList: (speaker, context) => host.userComputers.list(speaker as never, context as never) as never,
    userComputersRequest: (speaker, operation, active, context) => host.userComputers.request(speaker as never, operation as never, active, context as never),
    sharedComputersList: (principal) => host.sharedComputers.list(principal),
    sharedComputersRequest: (operation, principal, active) => host.sharedComputers.request(operation as never, principal, active),
    readPersonalCopy: (principal, kind, name) => host.readPersonalCopy(host.DATA_DIR, principal, kind, name),
    computerOff: (botId) => host.store.bot(botId)?.computer === "off",
    gateChecked: (capability) => host.savedSteps.gateChecked(capability as InternalCapability),
    requestHelpLease: (controlKey, reason) => host.computerControl.requestHelpLease(controlKey, reason),
    expireHelp: (controlKey, requestId) => host.computerControl.expireHelp(controlKey, requestId),
    activeGroupTurnForBot: host.activeGroupTurnForBot,
    blockedTarget: (bot, room) => host.blockedTarget(bot as never, room as never),
    computerSelectionMove: (threadId) => host.computerSelectionMoves.get(threadId),
    taskSurfacePin: (botId, threadId) => host.honouredPin(host.store.taskByThread(botId, threadId)),
    notify: host.notify
  }),
  host.createInternalSessionsRoutes({
    summarizeRecall: async (bot, query, sessions) => {
      const engine = host.botTextEngine(bot.id, "session-summary");
      return engine ? host.summarizeSessions((prompt, options) => engine.generateText(prompt, options), bot.name, query, sessions) : null;
    },
    bot: (id) => (host.store.bot(id) ?? undefined) as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["bot"]>,
    bots: () => host.store.bots as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["bots"]>,
    tasks: (botId) => host.store.tasks(botId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["tasks"]>,
    taskByThread: (botId, threadId) => host.store.taskByThread(botId, threadId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["taskByThread"]>,
    groups: () => host.store.groups as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groups"]>,
    groupByThread: (threadId) => host.store.groupByThread(threadId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groupByThread"]>,
    isConfidentialThread: (threadId) => host.store.isConfidentialThread(threadId),
    ownsThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      return owner ? { group: (owner.group ?? undefined) as NonNullable<ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groupByThread"]>> | undefined } : null;
    },
    threadBusy: host.threadBusy,
    awaitingAnswer: (threadId) => host.coordinator.awaitingAnswer(threadId),
    activeDirect: (threadId) => host.coordinator.activeDirect(threadId),
    appendMessage: (threadId, message) => host.store.appendMessage(threadId, message as never),
    patchAttachment: (threadId, messageId, patch) => Boolean((host.store.botByThread(threadId) || host.store.groupByThread(threadId)) && host.store.patchMessage(threadId, messageId, patch)),
    attachmentWords: (principal, state) => host.attachmentDeliveryWords(host.languageOfPerson(principal || undefined), state),
    patchTask: (botId, threadId, patch) => host.store.patchTask(botId, threadId, patch),
    setTaskClosedBy: (botId, threadId, closedBy) => host.store.setTaskClosedBy(botId, threadId, closedBy),
    roomPostEligibility: (bot, group) => host.roomPostEligibility(bot as unknown as BotRecord, group as unknown as GroupRecord),
    attachmentVm: (capability) => host.attachmentVmForTurn(capability as InternalCapability) as unknown as Promise<import("./routes/internal-sessions.ts").InternalSessionsVm | undefined>,
    personDirectTurn: (bot, threadId) => host.personDirectTurn(bot as unknown as BotRecord, threadId),
    messageFileRoots: (botId, threadId) => host.messageFileRootsForThread(botId, threadId),
    closedProjectsForThread: (botId, threadId, readers) => host.closedProjectsForThread(botId, threadId, readers),
    personPlaceFile: (capability, path, maxBytes) => host.personPlaces.readFromPersonPlace(capability, path, maxBytes),
    dataDir: () => host.DATA_DIR,
    isActive: (capability) => host.internalCapabilityIsActive(capability as InternalCapability),
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    computerHeld: (botId) => host.botComputerControlSnapshot(botId).held,
    commandVariables: (botId, threadId) => host.commandVariablesFor(botId, threadId),
    touchVmIdle: (vm) => host.localVmIdleFor(vm as unknown as LocalVmTarget).touch(),
    containerRuntime: async () => (await host.containerRuntimeStatus()).runtime ?? undefined,
    containerExec: (vm, command, opts) => host.containerExec(vm as unknown as LocalVmTarget, command, {
      ...opts,
      runtime: opts.runtime as "container" | "docker" | "podman"
    }),
    roomFeedsBot: (group, bot) => host.roomFeedsBot(group as unknown as GroupRecord, bot as Pick<BotRecord, "visibility">),
    privateRecallFilter: (bot, threadId) => host.privateRecallFilter(bot as unknown as BotRecord, threadId),
    noteCarriedThreads: (botId, threadId, carried) => host.store.noteCarriedThreads(botId, threadId, carried),
    turnSpeaker: (threadId) => host.turnSpeakerPrincipals.get(threadId),
    localPrincipalId: host.localPrincipalId,
    isPerspicax: () => host.IDENTITY.kind === "perspicax",
    runningTurnInstance: (bot, threadId) => {
      const instance = host.runningTurnInstance(bot as unknown as BotRecord, threadId);
      return instance ? { driverKind: instance.driverKind } : null;
    },
    scopedSkillInventory: (bot, instance, person) =>
      host.scopedSkillInventory(bot as unknown as BotRecord, instance, person) as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["scopedSkillInventory"]>,
    stagedSkillListing: (staged) => host.stagedSkillListing(staged),
    skillAuthoringEnabled: () => host.skillAuthoringEnabled(host.cfg),
    vaultPrincipal: (threadId) => host.vaultPrincipalForThread(threadId),
    personalFeatureOn: (feature, installation, principalId) => host.personalFeatureOn(feature, installation, principalId),
    appliesDirectly: host.appliesDirectly,
    skillProposalPersistence: host.skillProposalPersistence,
    recordSkillLearned: (threadId, skillName) =>
      host.recordMastery([{ person: host.achievementThreadPerson(threadId) ?? "", fact: { kind: "skill.learned", skill: skillName } }]),
    keptCardRule: (bot, threadId, candidate, classes) =>
      host.keptCardRule(bot as unknown as BotRecord, threadId, candidate, classes as Parameters<typeof keptCardRule>[3]),
    appendSkillRequestCard: (args) => host.appendSkillRequestCard(args),
    applyOwnStagedSkill: (from, threadId, staged, direct) =>
      host.applyOwnStagedSkill(from as unknown as BotRecord, threadId, staged, direct),
    appendDecision: (row) => host.appendDecision(host.DATA_DIR, row as Parameters<typeof appendDecision>[1])
  }),
  host.createInternalRequestsRoutes({
    bot: (id) => (host.store.bot(id) ?? undefined) as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["bot"]>,
    bots: () => host.store.bots as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["bots"]>,
    ownsThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      return owner ? { group: owner.group } : null;
    },
    messagesFor: (threadId) => host.store.messagesFor(threadId),
    listRoutines: () => (host.routines?.listRoutines() ?? []) as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["listRoutines"]>,
    listRuns: () => (host.routines?.listRuns() ?? []) as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["listRuns"]>,
    listWebhooks: () => host.webhooks.list(),
    timeZone: () => host.routineTimeZone(),
    canReachPeer: (from, target) => host.canReachPeer(from as unknown as BotRecord, target as unknown as BotRecord),
    primaryBotSameOwner: host.primaryBotSameOwner,
    surfaceRoutineHolders: (from) => host.surfaceRoutineHolders(from as unknown as BotRecord),
    peerAccessHelp: host.PEER_ACCESS_HELP,
    proposalPersistence: host.proposalPersistence,
    safetyPrincipal: host.safetyPrincipal,
    // the routes' bridge to the review, which reads the turn's Full access
    // itself (setSafetyFullAccess); full-access: safety-review
    safetyPermissionEffect: (input) => host.safetyPermissionEffect(input as Parameters<typeof safetyPermissionEffect>[0]),
    primaryAskedProposal: host.primaryAskedProposal,
    journalRefusedQuote: host.journalRefusedQuote,
    withPrimaryAsked: host.withPrimaryAsked,
    settleProposalByRule: (bot, threadId, proposed, resolve) =>
      host.settleProposalByRule(bot as unknown as BotRecord, threadId, proposed, resolve),
    safetyArm: host.safetyArm,
    appendDecision: (row) => host.appendDecision(host.DATA_DIR, row as Parameters<typeof appendDecision>[1]),
    submitRoutine: host.createRoutineTurnSubmit(host.routineRequests, {
      privateThreads: host.privateThreads, groupByThread: (id) => host.store.groupByThread(id), turnStartFor: host.turnStartFor, speaker: (id) => host.turnSpeakers.get(id) }),
    resolveRoutine: (args) => host.routineRequests.resolve(args),
    submitProfile: (input) => host.profileRequests.submit(input as unknown as Parameters<typeof profileRequests.submit>[0]),
    soulSorted: (botId) => host.soulSorter.flush(botId),
    resolveProfile: (args) => host.profileRequests.resolve(args) as { claimed: boolean; state: string; targetBotId: string },
    submitModel: (input) => host.modelRequests.submit(input as unknown as Parameters<typeof modelRequests.submit>[0]),
    resolveModel: (args) => host.modelRequests.resolve(args) as { claimed: boolean; state: string; targetBotId: string },
    engineDisplayName: (instanceId) => host.registry.get(instanceId)?.displayName,
    primaryTurnGate: host.primaryTurnGate,
    checkPersonQuote: host.checkPersonQuote,
    effectiveBotOwner: host.effectiveBotOwner,
    customRuleWhen: (ownerId, ruleId) => host.customRules.get(ownerId, ruleId)?.when,
    askedChange: host.askedChange,
    submitRule: (input) => host.ruleRequests.submit(input as unknown as Parameters<typeof ruleRequests.submit>[0]),
    resolveRule: (args) => host.ruleRequests.resolve(args) as { claimed: boolean; state: string },
    appendAdminAction: (row) => host.appendAdminAction(host.DATA_DIR, row as Parameters<typeof appendAdminAction>[1]),
    identityKind: () => host.IDENTITY.kind,
    isActive: (capability) => host.internalCapabilityIsActive(capability as InternalCapability),
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    describeInstances: () => host.registry.describe(),
    canAccessBot: (from, target) => host.canAccessBot(from as unknown as BotRecord, target as unknown as BotRecord),
    peerAllowed: (from, target) => host.peerAllowed(from as unknown as BotRecord, target as unknown as BotRecord),
    peerInScope: (from, target) => host.peerInScope(from as unknown as BotRecord, target as unknown as BotRecord),
    archivedAgent: (bot) => host.archivedAgent(bot as unknown as BotRecord),
    teamSetupTeams: host.teamSetupTeams,
    canAccessTeam: (bot, name, sectionId) => {
      const owner = host.effectiveBotOwner(bot as unknown as BotRecord);
      const resolve = (label: string) => host.sectionChannels?.byNameForOwner(label, owner)?.id ?? null;
      const targetId = sectionId ?? (name ? resolve(name) ?? undefined : undefined);
      return host.canAccessTeam(bot as unknown as BotRecord, name, targetId, resolve);
    },
    orgOfferedEngines: host.orgOfferedEngines,
    consoleEngineAllowed: host.consoleEngineAllowed,
    orgEngineHidden: host.orgEngineHidden,
    orgOwnAccountsOutsideList: host.orgOwnAccountsOutsideList,
    personPaysEngine: host.personPaysEngine,
    ownerBotsReadOnly: host.ownerBotsReadOnly,
    // Same body as BOTS_READ_ONLY (declared later in this file).
    botsReadOnlyBody: { error: "org_bots_read_only", message: "Your administrator lets you use shared bots only." },
    submitTeamSetup: (input) => host.teamSetupRequests.submit(input as unknown as Parameters<typeof teamSetupRequests.submit>[0]),
    submitBotDeletion: (input) => host.teamSetupRequests.submitDeletion(input as unknown as Parameters<typeof teamSetupRequests.submitDeletion>[0]),
    submitPluginImport: (input) => host.submitPluginTeamImport(input),
    fullAccessForSource: host.fullAccessForSource,
    broadcastBot: (bot) => host.broadcast({ kind: "bot", bot: host.wireBot(bot as unknown as BotRecord) })
  })
  ];
}
