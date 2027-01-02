// @ts-nocheck

export function registerUserSandboxRoutes({ ROUTES, createUserSandboxRoutes, userSandbox, IDENTITY, userSandboxTurnRunning }: Record<string, any>) {
  ROUTES.push(createUserSandboxRoutes({
    manager: () => userSandbox,
    organization: IDENTITY.kind === "perspicax",
    turnRunning: userSandboxTurnRunning
  }));
}

export function registerCredentialVaultRoutesGroup({
  ROUTES, createCredentialVaultRoutes, credentialVault, onePassword, credentialVaultPrincipal, IDENTITY, store,
  personBrowserSession, browserRuntime, appendAdminAction, DATA_DIR, orgAuditActor, decisionActorFor,
  vaultExportAllowed, credentialVaultPersonRefusal, DESKTOP_MANAGED, ruleManager, localPrincipalId, securityKeys,
  settingsStepUp, recentPersonSignIn, actConfirmed, settingsStepUpGate, outbound, secretMessage,
  resumeSecretCard, createTeamBotVaultRoutes, soloMayManage, ownerOrAdminOf, isBotActSession, canOnBot,
  authzViewerFor, botFacts, orgAdminCaller,
}: Record<string, any>) {
  ROUTES.push(createCredentialVaultRoutes({
    vault: credentialVault,
    secretManager: onePassword,
    principal: credentialVaultPrincipal,
    organization: IDENTITY.kind === "perspicax",
    botExists: (id) => Boolean(store.bot(id)),
    // The vault card's "I'll sign in myself": the bot's own browser for that
    // conversation is armed first, and its password and code fields emptied at Done.
    browser: {
      armForPerson: async (botId, threadId) => {
        const session = await personBrowserSession(botId, threadId);
        return session ? browserRuntime.armForPerson(session, botId) : "This bot has no browser here.";
      },
      clearAfterPerson: async (botId, threadId) => {
        const session = await personBrowserSession(botId, threadId);
        return session ? browserRuntime.clearAfterPerson(session) : null;
      },
      armedForPerson: async (botId, threadId) => {
        const session = await personBrowserSession(botId, threadId);
        return session ? browserRuntime.armedForPerson(session) : false;
      },
      endForPerson: async (botId, threadId) => {
        const session = await personBrowserSession(botId, threadId);
        if (session) browserRuntime.endPersonSignIn(session);
      }
    },
    // Counts and ids only (server/routes/credential-vault.ts): never a name,
    // a site or a value.
    // On the desktop and on a server alike (admin-activity, category security).
    audit: (action, auth, detail) => appendAdminAction(DATA_DIR, {
      category: "security", action, target: { kind: "person", id: credentialVaultPrincipal(auth) ?? "unknown" },
      after: detail,
      actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
    }),
    // 2026-10-18: an export file holds the values in clear. Only the person
    // (credentialVaultPersonRefusal), with their security key when they have
    // one (whatever classes they chose; off an organization server the
    // vault's owner's key), else a sign-in younger than 15 minutes, as for a
    // first key. The desktop's own person counts as present; a headless
    // server's loopback never does (a bot's shell is a loopback caller there).
    // 2026-10-18: an organization admin may turn exports off for everyone
    // (organization.allowVaultExport); the list says so to the app.
    exportBlocked: () => !vaultExportAllowed(),
    exportGate: (auth, input) => {
      const refused = credentialVaultPersonRefusal(auth);
      if (refused) return refused;
      if (auth.kind === "loopback" && !DESKTOP_MANAGED) return { status: 403, body: { error: "Export your vault from the app, signed in.", code: "reauth_required" } };
      const person = IDENTITY.kind === "perspicax" ? ruleManager(auth) : localPrincipalId();
      if (person && securityKeys.hasKey(person)) {
        return settingsStepUp(securityKeys, person, "credentials.export", { format: input.format }, input.stepUp, []);
      }
      // an interactive sign-in, never a session's age: a bot can redeem a
      // pairing code into a new session (server/auth/recent-sign-in.ts)
      const fresh = recentPersonSignIn(auth, { desktopManaged: DESKTOP_MANAGED });
      return fresh ? null : { status: 403, body: { error: "Sign in again, then export your vault.", code: "reauth_required" } };
    },
    importGate: (auth) => credentialVaultPersonRefusal(auth),
    // Reveal and a purchase answer are the person's. Their Primary Bot may
    // answer a purchase when they asked, in this turn (actConfirmed).
    ownerGate: (auth) => (actConfirmed()?.primary ? null : credentialVaultPersonRefusal(auth)),
    viaPrimary: () => actConfirmed()?.primary?.botName ?? null,
    purchaseStepUp: (auth, detail, stepUp) => settingsStepUpGate(
      IDENTITY.kind === "perspicax" ? ruleManager(auth) : localPrincipalId(),
      "purchase.allow", detail, stepUp,
    ),
    purchaseAnswered: (listing, note) => outbound.purchaseAnswered(listing, note),
    cards: {
      find: (botId, threadId, messageId) => secretMessage(botId, threadId, messageId)?.secret ?? null,
      patch: (_botId, threadId, messageId, secret) => { store.patchMessage(threadId, messageId, { secret }); },
      resume: (botId, threadId, messageId, outcome, prompt) => resumeSecretCard(botId, threadId, messageId, outcome, prompt)
    }
  }));
  // Shared logins of a team bot: managers only (owner, manage grant, org admin).
  ROUTES.push(createTeamBotVaultRoutes({
    vault: credentialVault,
    botExists: (id) => Boolean(store.bot(id)),
    mayManage: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      if (IDENTITY.kind !== "perspicax") {
        return soloMayManage(auth, {
          ownerOrAdmin: auth.kind === "loopback" || ownerOrAdminOf(auth, bot),
          actOrEphemeral: auth.kind === "session" && Boolean(auth.session.ephemeral || isBotActSession(auth.session)),
          loopbackOptIn: process.env.SAGAX_CREDENTIAL_VAULT_LOOPBACK === "1"
        });
      }
      if (auth.kind === "session" && (auth.session.ephemeral || isBotActSession(auth.session))) return false;
      return canOnBot(authzViewerFor(auth), "bot.manage", botFacts(bot));
    },
    audit: (action, auth, detail) => appendAdminAction(DATA_DIR, {
      category: "security", action, target: { kind: "bot", id: String(detail.botId ?? "unknown") },
      after: detail,
      actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
    })
  }));
  ROUTES.push(outbound.routes({
    principal: credentialVaultPrincipal,
    ownerGate: (auth) => (actConfirmed()?.primary ? null : credentialVaultPersonRefusal(auth)),
    viaPrimary: () => actConfirmed()?.primary?.botName ?? null,
    isAdmin: (auth) => IDENTITY.kind === "perspicax" && orgAdminCaller(auth),
    // a call costs money: the same key as a purchase
    stepUp: (auth, detail, stepUp) => settingsStepUpGate(IDENTITY.kind === "perspicax" ? ruleManager(auth) : localPrincipalId(), "purchase.allow", detail, stepUp),
    audit: (auth, action, detail) => appendAdminAction(DATA_DIR, {
      category: "security", action, target: { kind: "person", id: credentialVaultPrincipal(auth) ?? "unknown" },
      after: detail, actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
    })
  }));
}

export function registerPageDataRoutesGroup({
  ROUTES, createPageDataRoutes, publishedPages, pageReaderFor, isBotActSession, IDENTITY, principals,
  pageOwnerActive, pageThreadName, pageSources, pageOrgRule, customRules, pageDataApprovals, pageLinkApprovals,
  pageDataWatch, pageDataRefresh, pageStore, pageFiles, redactSecretsInText, pageLive, pageReaderBot,
  botTextEngine, pageActionsHost, DATA_DIR, confirmHeldCard, pageReaderConnectors, createAppConnectorRoutes,
  store, channelFilterViewerId, botThreadReadable,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createPageDataRoutes({
    pages: publishedPages,
    reader: (auth) => pageReaderFor(auth),
    botAct: (auth) => auth.kind === "session" && isBotActSession(auth.session),
    teamsOf: (principalId) => IDENTITY.kind === "perspicax" ? (principals.byId(principalId)?.teams ?? []).map((team) => team.id) : [],
    ownerActive: pageOwnerActive,
    names: (ids) => Object.fromEntries(ids.map((id) => [id, pageThreadName(id)])),
    sources: pageSources,
    // the organization's Deny and Ask first for one call a page makes (a data
    // read, a model question), in the reader's context: no bot of the page's
    // owner is named (an organization rule applies to every bot and person)
    orgRule: (call) => pageOrgRule(customRules.orgRules(), call),
    approvals: pageDataApprovals,
    links: pageLinkApprovals,
    watch: pageDataWatch,
    refresh: pageDataRefresh,
    store: pageStore,
    files: pageFiles,
    // #3413 lot 6: a version the page proposes is its reader's own edit
    propose: (pageId, input) => publishedPages.edit(pageId, input),
    redact: redactSecretsInText,
    live: pageLive,
    // #3413 lot 4: one tool-free answer on the reader's own engine and account:
    // their Primary Bot's (else their first visible bot's), never the page owner's
    model: {
      ask: async ({ viewer, text }) => {
        const bot = pageReaderBot(viewer);
        const engine = bot ? botTextEngine(bot.id, "page-model") : null;
        if (!engine) throw new Error("no engine of the reader can answer");
        return engine.generateText(text, { noThinking: true });
      },
    },
    actions: pageActionsHost({ dataDir: DATA_DIR, mcp: () => liveDeps.perspicaxMcp, invalidate: (pageId, person) => pageLive.connector(pageId, person, "perspicax"), bot: pageReaderBot, thread: (botId) => (0, liveDeps.botMainThread)(botId), hold: confirmHeldCard }),
    // #3413 lot 7, and a chat app's connector.call (R6): the same hub,
    // verdict, approvals and journal. A chat app is not a second path.
    connectors: pageReaderConnectors,
  }));
  ROUTES.push(createAppConnectorRoutes({
    bot: (id) => store.bot(id),
    room: (threadId) => Boolean(store.groupByThread(threadId)),
    messages: (threadId) => store.messagesFor(threadId),
    mayRead: (auth, botId, threadId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      const viewerId = channelFilterViewerId(auth);
      return !viewerId || botThreadReadable(bot, threadId, viewerId, "thread.read");
    },
    reader: (auth) => pageReaderFor(auth),
    botAct: (auth) => auth.kind === "session" && isBotActSession(auth.session),
    approvals: pageDataApprovals,
    connectors: pageReaderConnectors,
  }));
}

export function registerPersonConnectionRoutes({
  ROUTES, createPersonConnectionRoutes, IDENTITY, ownIntegrationsRefusal, userSandbox, readPersonGithub,
  githubConnect, personGithubStatus, personGithub, syncGithubToSandbox, personalServerListing,
  addPersonalMcpServer, updatePersonalMcpServer, personConnections, stdioRelay, PersonConnectionsError,
  personOAuth, startMcpSignIn, personalRemoteSpec,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createPersonConnectionRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    ownIntegrationsRefusal,
    sandboxConfigured: () => Boolean(userSandbox),
    github: {
      status: (principalId) => {
        const { connection, unreadable } = readPersonGithub(principalId);
        return githubConnect.probeStatus(principalId, connection, unreadable);
      },
      startDevice: (principalId) => githubConnect.startDeviceFlow(principalId),
      connectToken: async (principalId, token) => {
        await githubConnect.connectWithToken(principalId, token);
        return personGithubStatus(principalId);
      },
      disconnect: async (principalId) => {
        const previous = personGithub(principalId);
        githubConnect.disconnect(principalId);
        await syncGithubToSandbox(principalId, null, undefined, previous);
      }
    },
    servers: {
      // #4504: each server with its update fields (a command pinned to a package version)
      list: async (principalId) => (await personalServerListing(principalId)).map((server) => ({
        ...server,
        ...liveDeps.connectorUpdates.fields({ scope: "me", target: "me", name: server.name, ...(server.kind === "stdio" ? { command: server.command, args: server.args } : {}) }),
      })),
      add: (principalId, body) => addPersonalMcpServer(principalId, body),
      // Edit from Plugins > Me: the add body replaces the server (renamed when
      // the body names another one). A token or env left out is kept, so the
      // screen never has to show a secret; an unchanged OAuth address keeps
      // its sign-in. Any refusal puts the previous server back as it was.
      update: (principalId, name, body) => updatePersonalMcpServer(principalId, name, body),
      setEnabled: async (principalId, name, enabled) => {
        personConnections.setEnabled(principalId, name, enabled);
        if (!enabled) stdioRelay.closePerson(principalId, name);
      },
      remove: async (principalId, name) => {
        if (!personConnections.remove(principalId, name)) throw new PersonConnectionsError("No server with that name.", "not_found", 404);
        stdioRelay.closePerson(principalId, name);
        await personOAuth(principalId).forget(name).catch(() => undefined);
      },
      oauthStart: async (principalId, name, req, body, auth) => {
        const server = personConnections.servers(principalId)[name];
        if (!server) return { status: 404, body: { error: "No server with that name.", code: "not_found" } };
        if (server.kind !== "remote" || server.auth !== "oauth") return { status: 400, body: { error: "This server does not sign in with OAuth.", code: "not_oauth" } };
        // The callback comes back to this server's public address (the same
        // /api/mcp-oauth/callback); the state names this person's sign-in.
        return startMcpSignIn(req, auth, name, personalRemoteSpec(server), body, personOAuth(principalId));
      },
      oauthDisconnect: async (principalId, name) => {
        const server = personConnections.servers(principalId)[name];
        if (server?.kind === "remote") await personOAuth(principalId).disconnect(name, personalRemoteSpec(server)).catch(() => undefined);
      }
    }
  }));
}

export function registerBotCapabilitiesRoutesGroup({
  ROUTES, createBotCapabilitiesRoutes, botCapabilitiesFor, createTeamBotFromThreadRoutes, store, viewerBotLevel,
  orgAdminCaller, cloudThreadRefusal, botThreadReadable, sessionPrincipal, IDENTITY, threadTitleGate,
  botOneShotText, memoryOverview, MEMORY_INDEX, readMemoryDoc, journalMemoryWrite, createBotWizardRoutes,
  botWizardStore, actorPrincipalId, ownerOrAdminOf, createPersonalSkillRoutes, personalSkills,
  skillsLibraryEnabled, cfg, fetchSkillFromSource, githubSkillFetch, githubCredentialsFor, localPrincipalId,
  samePerson, effectiveBotOwner,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createBotCapabilitiesRoutes({ resolve: botCapabilitiesFor }));
  // "Create a Team Bot from this conversation" (routes/team-bot-from-thread.ts):
  // the draft by the conversation's bot model, and the opt-in memory carry-over.
  // The bot itself goes through POST /api/bots and is shared with the team by
  // the existing Team Bot path (Sharing, Perspicax grants).
  ROUTES.push(createTeamBotFromThreadRoutes({
    bot: (id) => {
      const bot = store.bot(id);
      return bot && !bot.hidden ? { id: bot.id, name: bot.name } : undefined;
    },
    thread: (auth, botId, threadId) => {
      const bot = store.bot(botId);
      const task = bot ? store.taskByThread(botId, threadId) : undefined;
      if (!bot || !task) return null;
      if (viewerBotLevel(auth, bot) === null && !orgAdminCaller(auth) && auth.kind === "session" && !auth.scopes.includes("admin")) return null;
      if (cloudThreadRefusal(auth, threadId)) return null;
      if (!botThreadReadable(bot, threadId, sessionPrincipal(auth) ?? undefined)) return null;
      return { title: task.title, messages: store.messagesTail(threadId, 400).messages };
    },
    mayChange: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      if (IDENTITY.kind !== "perspicax") return auth.kind !== "session" || auth.scopes.includes("admin");
      const level = viewerBotLevel(auth, bot);
      return level === "owner" || level === "manage" || orgAdminCaller(auth);
    },
    generate: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const gate = threadTitleGate(bot);
      return gate.ok && gate.instance.generateText ? botOneShotText(bot, gate.instance, gate.instance.generateText.bind(gate.instance)) : null;
    },
    memoryNotes: (botId) => {
      try {
        const overview = memoryOverview(botId);
        return [
          ...(overview.index.bytes > 0 ? [{ path: MEMORY_INDEX, bytes: overview.index.bytes }] : []),
          ...overview.topics.map((topic) => ({ path: topic.path, bytes: topic.bytes })),
        ];
      } catch {
        return [];
      }
    },
    readNote: (botId, notePath) => readMemoryDoc(botId, notePath).text,
    writeNote: (_auth, botId, notePath, text) => { journalMemoryWrite(botId, notePath, text, { actor: "person", via: "api" }); }
  }));
  // The bot creation wizard (routes/bot-wizard.ts): the draft both apps
  // resume. The bot's fields, rules and routines keep their own routes; the
  // wizard's rights are the bot's owner's, never an administrator's.
  ROUTES.push(createBotWizardRoutes({
    drafts: botWizardStore,
    principal: (auth) => actorPrincipalId(auth).trim().toLowerCase(),
    bot: (id) => {
      const bot = store.bot(id);
      return bot && !bot.hidden ? { id: bot.id, name: bot.name, title: bot.title, description: bot.description, soul: bot.soul } : undefined;
    },
    mayChange: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && ownerOrAdminOf(auth, bot!);
    },
    generate: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const gate = threadTitleGate(bot);
      return gate.ok && gate.instance.generateText ? botOneShotText(bot, gate.instance, gate.instance.generateText.bind(gate.instance)) : null;
    }
  }));
  ROUTES.push(createPersonalSkillRoutes({
    skills: personalSkills,
    enabled: () => skillsLibraryEnabled(cfg),
    // #4504: a skill of the person's own from GitHub, read with their own access
    fetchSource: (person, source) => fetchSkillFromSource(source, githubSkillFetch(githubCredentialsFor(person))),
    updateFields: (skill) => liveDeps.skillUpdates.fields({ scope: "me", target: "me", name: skill.name, importedAt: skill.importedAt, ...(skill.github ? { github: skill.github } : {}) }),
    person: (auth) => IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) : localPrincipalId(),
    bots: (person) => store.bots.filter((bot) => IDENTITY.kind !== "perspicax" || samePerson(effectiveBotOwner(bot), person)).map((bot) => ({
      id: bot.id,
      name: bot.name,
      ownerUserId: effectiveBotOwner(bot),
      assignedSkills: bot.assignedSkills
    }))
  }));
}

export function registerSkillShareRoutesGroup({
  ROUTES, createSkillShareRoutes, privateNames, skillsLibraryEnabled, cfg, store, effectiveBotOwner, IDENTITY,
  samePerson, sessionPrincipal, localPrincipalId, personalSkills, botSkillsRefusal, computerOwner, callerCan,
  permissionRefusal, createPersonalPluginRoutes, personalPlugins, marketplaceViewer, mayShareMarketplaceOrgWide,
  mayManageMarketplaces, pluginMarketplacePolicy, orgAudit, orgAuditActor, createBotPluginRoutes, botPlugins,
  viewerBotLevel, orgAdminCaller, botLoadsPlugins, createLifecycleHookRoutes,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createSkillShareRoutes({
    privateNames,
    enabled: () => skillsLibraryEnabled(cfg),
    bot: (id) => {
      const bot = store.bot(id);
      return bot ? { id: bot.id, name: bot.name, ownerUserId: effectiveBotOwner(bot), assignedSkills: bot.assignedSkills } : null;
    },
    botsOfPerson: (person) => store.bots
      .filter((bot) => IDENTITY.kind !== "perspicax" || (person && samePerson(effectiveBotOwner(bot), person)))
      .map((bot) => ({ id: bot.id, name: bot.name, ownerUserId: effectiveBotOwner(bot), assignedSkills: bot.assignedSkills })),
    allBots: () => store.bots.map((bot) => ({ id: bot.id, name: bot.name, ownerUserId: effectiveBotOwner(bot), assignedSkills: bot.assignedSkills })),
    person: (auth) => IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) : localPrincipalId(),
    meRoot: (person) => personalSkills.root(person),
    mayChangeBot: (auth, botId) => botSkillsRefusal(auth, botId, true),
    mayShareOrganization: (auth) => {
      if (computerOwner(auth) || (IDENTITY.kind === "perspicax" && callerCan(auth, "skills.library"))) return null;
      return {
        status: 403,
        body: IDENTITY.kind === "perspicax"
          ? permissionRefusal("skills.library")
          : { error: "forbidden: only this computer's owner or an admin can share a skill with the organization", code: "skills_library_owner_only" }
      };
    },
    referenceMe: (person, before, after) => personalSkills.reference(person, before, after),
    patchAssigned: (botId, assignedSkills) => { store.patchBot(botId, { assignedSkills }); }
  }));
  ROUTES.push(createPersonalPluginRoutes({
    plugins: personalPlugins,
    person: (auth) => IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) : localPrincipalId(),
    actor: (auth) => IDENTITY.kind === "perspicax" ? sessionPrincipal(auth) ?? undefined : localPrincipalId(),
    viewer: marketplaceViewer,
    mayShareOrgWide: mayShareMarketplaceOrgWide,
    mayManageMarketplaces,
    policy: pluginMarketplacePolicy,
    changed: (person, action, detail, auth) => {
      orgAudit({ category: "security", action: `person.${action}`, target: { kind: "person", id: person.id }, changed: ["plugins"], after: detail, actor: orgAuditActor(auth) });
    }
  }));
  ROUTES.push(createBotPluginRoutes<BotRecord>({
    plugins: botPlugins,
    bot: (id) => store.bot(id) ?? undefined,
    mayRead: (auth, bot) => viewerBotLevel(auth, bot) !== null || orgAdminCaller(auth),
    // The owner, or a person who manages the bot (#65 rights), or an
    // organization admin (who could already change skills). A solo server:
    // the owner at this computer or an admin session.
    mayChange: (auth, bot) => {
      if (IDENTITY.kind !== "perspicax") return auth.kind !== "session" || auth.scopes.includes("admin");
      const level = viewerBotLevel(auth, bot);
      return level === "owner" || level === "manage" || orgAdminCaller(auth);
    },
    actor: (auth) => sessionPrincipal(auth) ?? undefined,
    viewer: marketplaceViewer,
    mayShareOrgWide: mayShareMarketplaceOrgWide,
    mayManageMarketplaces: (auth) => mayManageMarketplaces(auth),
    policy: pluginMarketplacePolicy,
    engineLoadsPlugins: botLoadsPlugins,
    changed: (bot, action, detail, auth) => {
      orgAudit({ category: "bot", action, target: (0, liveDeps.auditBotTarget)(bot.id), changed: ["plugins"], after: detail, actor: orgAuditActor(auth) });
    }
  }));
  ROUTES.push(createLifecycleHookRoutes({
    plugins: botPlugins,
    bot: (id) => store.bot(id) ?? undefined,
    mayRead: (auth, bot) => viewerBotLevel(auth, bot) !== null || orgAdminCaller(auth),
    mayChange: (auth, bot) => {
      if (IDENTITY.kind !== "perspicax") return auth.kind !== "session" || auth.scopes.includes("admin");
      const level = viewerBotLevel(auth, bot);
      return level === "owner" || level === "manage" || orgAdminCaller(auth);
    }
  }));
}

export function registerMessagesRoutesGroup({ ROUTES, createMessagesRoutes, DATA_DIR, IDENTITY, openMacPrivacyPane, createMacAppsRoutes }: Record<string, any>) {
  ROUTES.push(createMessagesRoutes({
    dataDir: DATA_DIR,
    host: () => ({ platform: process.platform, identityKind: IDENTITY.kind, bridgeAction: false }),
    openPrivacyPane: openMacPrivacyPane,
  }));
  ROUTES.push(createMacAppsRoutes({
    dataDir: DATA_DIR,
    host: () => ({ platform: process.platform, identityKind: IDENTITY.kind, bridgeAction: false }),
    openPrivacyPane: openMacPrivacyPane,
  }));
}

export function registerProactiveMetricsRoutesGroup({
  ROUTES, createProactiveMetricsRoutes, store, listedBotVisible, ownerOrAdminOf, proactiveMetrics,
  createBotEventSubscriptionRoutes, subscriptionRoutine, botEventSubscriptions, botEventDestinationCheck,
}: Record<string, any>) {
  ROUTES.push(createProactiveMetricsRoutes<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    sees: (auth, bot) => auth.kind === "loopback" || listedBotVisible(bot, auth.session.principalId),
    seesAll: (auth, bot) => ownerOrAdminOf(auth, bot),
    read: (botId, days) => proactiveMetrics.read(botId, days)
  }));
  ROUTES.push(createBotEventSubscriptionRoutes<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    sees: (auth, bot) => auth.kind === "loopback" || listedBotVisible(bot, auth.session.principalId),
    seesAll: (auth, bot) => ownerOrAdminOf(auth, bot),
    ownerId: (auth) => (auth.kind === "session" ? auth.session.principalId?.trim() : "") || "local",
    routine: subscriptionRoutine,
    store: botEventSubscriptions,
    checkDestination: botEventDestinationCheck
  }));
}

export function registerPerspicaxRoleRoutes({
  ROUTES, createPerspicaxRoleRoutes, channelViewerId, localPrincipalId, store, channelFilterViewerId,
  authzViewerFromId, canOnBot, botFacts, answerRoleTransition, roleJournal, chainRoleRoutes, heldRolesRoute,
  routineCoverageRoute, createRoleTabRoutes, sendMissingRoleToAdmins,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createPerspicaxRoleRoutes({
    actor: (auth) => channelViewerId(auth) ?? localPrincipalId(),
    mayUseBot: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      const viewerId = channelFilterViewerId(auth);
      if (!viewerId) return true;
      const viewer = authzViewerFromId(viewerId);
      return Boolean(viewer && canOnBot(viewer, "bot.use", botFacts(bot)));
    },
    answerTransition: (input) => answerRoleTransition(input),
    rules: ({ botId, actor }) => ({ status: 200, body: { rules: roleJournal.rulesFor(botId, actor) } }),
    removeRule: ({ botId, actor, id }) => roleJournal.removeRule(botId, actor, id) ? { status: 200, body: { ok: true } } : { status: 404, body: { error: "no such rule" } },
    // 2026-11-05: picker (batch 3), routine coverage (batch 4), Roles tab (batch 5)
    more: chainRoleRoutes(
      (ctx, input) => heldRolesRoute(ctx, input),
      (ctx, input) => routineCoverageRoute(ctx, input),
      createRoleTabRoutes({
        journal: roleJournal,
        perspicaxGet: async (principalId, path) => {
          const answer = await liveDeps.roleJournalClient.call(principalId, "GET", path, undefined, { timeoutMs: 8_000 });
          return answer.ok ? { ok: true, body: answer.body } : { ok: false };
        },
        sendToAdmins: (input) => sendMissingRoleToAdmins(input),
      }),
    ),
  }));
}

export function registerOrgLibraryRoutes({
  ROUTES, createOrgLibraryRoutes, packageImportDeps, defaultSelection, creatingBotOwnerId, projectBotTranscript,
  publicBot, store, viewerForApproval, publicGroupState,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createOrgLibraryRoutes({
    library: () => liveDeps.orgLibrary,
    importDeps: async () => packageImportDeps(await defaultSelection()),
    roomOwner: (auth) => creatingBotOwnerId(auth),
    projectBot: (bot, auth) => projectBotTranscript(publicBot(store.bot(bot.id) ?? bot), viewerForApproval(auth)),
    projectGroup: (group) => ({ ...publicGroupState(store.group(group.id) ?? group), messages: [] })
  }));
}

export function registerMeetingRoutes({
  ROUTES, createMeetingRoutes, meetingService, meetingNotetakerEnabled, cfg, approvalAnswerRefusal,
  cardAnswerRefusal,
}: Record<string, any>) {
  /** One-time phone-call acceptable-use consent card (server/routes/phone-call-consent.ts). */
  ROUTES.push(createMeetingRoutes({
    meetings: () => meetingService,
    enabled: () => meetingNotetakerEnabled(cfg),
    refusal: (auth, threadId, requestId) => approvalAnswerRefusal(auth, threadId, requestId) ?? cardAnswerRefusal(auth, threadId, requestId, "allow")
  }));
}
