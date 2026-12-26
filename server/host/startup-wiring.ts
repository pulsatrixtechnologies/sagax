// @ts-nocheck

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

export function buildBrowserCleanup({
  BrowserCleanupCoordinator, join, DATA_DIR, browserEngineStatus, browserSessionId, clearBrowserSessionState,
  browserEngineEncryptionKey, rmSync, browserProfileDirectory,
}: Record<string, any>) {
  // The coordinator keeps its durable journal and replay; this is its outbox.
  const browserCleanup: BrowserCleanupCoordinator = new BrowserCleanupCoordinator({
    file: join(DATA_DIR, "browser-cleanups.json"),
    send: (request) => {
      // Cleanup may only run the engine Sagax itself configured or
      // downloaded. A binary the ambient PATH turned up — on a dev machine, a
      // global wrapper that shadows the harness PATH and rewrites the session
      // key — is not that engine: a close through it can fail and wedge the
      // journal on retries. Without a managed engine no daemon could still
      // autosave the session, so the erase below can acknowledge directly.
      const status = browserEngineStatus({ managedOnly: true });
      // Guest sessions are throwaway and never saved, so only the bot's own
      // session and shared profile sessions have state to clear.
      const sessions = request.type === "openmausbot:browser-bot-deleted" && request.botId
        ? [browserSessionId(request.botId, "")]
        : request.partitionId
          ? [browserSessionId("", request.partitionId)]
          : [];
      // Failed erasure leaves the committed intent pending for retry; it must
      // never acknowledge that saved state was removed when it was not.
      const work = status.kind === "ready" && sessions.length
        ? Promise.all(sessions.map(async (session) => {
            const ok = await clearBrowserSessionState(status.binaryPath, session, { encryptionKey: browserEngineEncryptionKey() });
            if (!ok) console.warn(`browser cleanup: could not clear saved state for session ${session}; restart Sagax to retry this profile's cleanup. Do not use state clear --all: it erases other profiles too.`);
            return ok;
          }))
        : Promise.resolve(sessions.map((session) => {
            // No engine to ask: the kept Chrome profile (sign-ins) is still removed from disk.
            try { rmSync(browserProfileDirectory(session), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); return true; }
            catch { return false; }
          }));
      void work.then((results) => results.every(Boolean), (error) => {
        console.warn("browser cleanup: could not clear saved session state", error);
        return false;
      }).then((ok) => {
        browserCleanup.receive({ type: "openmausbot:browser-lifecycle-result", requestId: request.requestId, ok });
      }).catch((error) => {
        console.warn("browser cleanup: could not acknowledge cleanup", error);
      });
      return true;
    }
  });
  return browserCleanup;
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

export function buildHeadlessTasks({
  createHeadlessTaskRunner, DATA_DIR, newId, syncHeadlessTeam, headlessBotByName, teammateEngineProblem,
  askBotAndWait, HEADLESS_TASK_WAIT_MS,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const headlessTasks = createHeadlessTaskRunner({
    dir: DATA_DIR,
    bootId: newId(),
    syncTeam: syncHeadlessTeam,
    log: (line) => console.warn(line),
    async run(task, place) {
      const bot = headlessBotByName(task.bot);
      if (!bot) return { ok: false, reason: `No bot named ${task.bot} here. Apply the team again (sagax team apply FILE).` };
      const problem = teammateEngineProblem(bot);
      if (problem) return { ok: false, reason: `${bot.name} cannot work: ${problem}.` };
      const title = `Task: ${task.text.replace(/\s+/g, " ").trim()}`.slice(0, 60).trim();
      const thread = liveDeps.store.createTask(bot.id, title, false);
      if (!thread) return { ok: false, reason: "Could not open a conversation for the task." };
      place({ botId: bot.id, threadId: thread.threadId });
      const outcome = await askBotAndWait(bot.id, task.text, -1, undefined, undefined, thread.threadId,
        { timeoutMs: HEADLESS_TASK_WAIT_MS, speaker: { origin: "operator" } });
      if (outcome.status === "reply") return { ok: true, text: outcome.text };
      if (outcome.status === "timeout") return { ok: false, reason: `${bot.name} did not finish within ${Math.round(HEADLESS_TASK_WAIT_MS / 60_000)} minutes; the conversation "${title}" keeps going in the app.` };
      return { ok: false, reason: outcome.text };
    }
  });
  return headlessTasks;
}

export function buildUserSandbox({
  IDENTITY, userSandboxSettingsFromEnv, sandboxdKeySource, readFileSync, sandboxdClient, SandboxClusterWaker,
  sandboxdHealth, UserSandboxManager, noteSandboxClusterWait, sandboxBackendFor, sandboxRouteFromEnv, join,
  DATA_DIR,
}: Record<string, any>) {
  // Perspicax has theirs stopped now and deleted after the grace period.
  const userSandbox: UserSandboxManager | null = (() => {
    if (IDENTITY.kind !== "perspicax") return null;
    const settings = userSandboxSettingsFromEnv();
    if (!settings) return null;
    // The first line of the key file signs; the file is reread when it changes,
    // so a key rotation needs no restart (server/sandbox/sandboxd-auth.ts).
    let keys: (() => readonly string[]) | null = null;
    const sandboxdKey = () => (keys ||= sandboxdKeySource(settings.keyFile))()[0]!;
    const kubernetesTls = settings.kubernetesUrl && settings.tlsCaFile ? { ca: readFileSync(settings.tlsCaFile) } : null;
    const kubernetes = settings.kubernetesUrl && kubernetesTls
      ? sandboxdClient(settings.kubernetesUrl, sandboxdKey, fetch, kubernetesTls)
      : undefined;
    // The cluster wake (server/sandbox/sandbox-k8s-wake.ts): only with a Kubernetes
    // provisioner and a webhook. The URL stays inside the waker.
    const kubernetesWaker = kubernetes && settings.kubernetesUrl && kubernetesTls && settings.wake
      ? new SandboxClusterWaker({ settings: settings.wake, health: sandboxdHealth(settings.kubernetesUrl, kubernetesTls) })
      : undefined;
    const manager = new UserSandboxManager({
      client: sandboxdClient(settings.url, sandboxdKey),
      ...(kubernetes ? { kubernetes } : {}),
      ...(kubernetesWaker ? { kubernetesWaker, onClusterWait: noteSandboxClusterWait } : {}),
      backendFor: (principalId, botId) => sandboxBackendFor(sandboxRouteFromEnv(), principalId, botId),
      instance: settings.instance,
      stateFile: join(DATA_DIR, "user-sandbox-deletions.json"),
      graceMs: settings.graceMs
    });
    manager.start();
    return manager;
  })();
  return userSandbox;
}

export function buildBotTailscaleService({ BotTailscaleService, DATA_DIR, userSandbox }: Record<string, any>) {
  /** Connect apps > Tailscale: person-scoped join of their bot computer. */
  const botTailscaleService = new BotTailscaleService(DATA_DIR, {
    listComputers: (scope) => {
      const id = scope.organization ? `sandbox:${scope.principalId}` : "sandbox:local";
      return [{ id, label: "Bot computer", place: "sandbox" as const }];
    },
    sandboxExecFor: async (computerId, scope) => {
      if (!userSandbox) return null;
      const expected = scope.organization ? `sandbox:${scope.principalId}` : "sandbox:local";
      if (computerId !== expected) return null;
      if (!scope.organization) return null;
      const who = scope.principalId;
      return {
        async exec(input) {
          const result = await userSandbox!.exec(who, {
            argv: input.argv,
            env: input.env,
            timeoutSec: Math.max(1, Math.ceil((input.timeoutMs ?? 30_000) / 1000)),
            maxOutputBytes: 256_000,
          });
          return {
            exitCode: result.exitCode ?? 1,
            stdout: result.stdout,
            stderr: result.stderr,
          };
        },
      };
    },
  });
  return botTailscaleService;
}

export function buildSummaryTasks({
  createSummaryTasks, IDENTITY, cfg, personSettings, personSettingsOwner, effectiveBotOwner, saveConfig,
  summaryWritersForViewer, getLeafHost, hostedModels, registry, policyModelRefusal, bookedOneShot, store,
}: Record<string, any>) {
  const summaryTasks = createSummaryTasks({
    kind: () => IDENTITY.kind,
    installation: () => cfg,
    person: (owner) => personSettings.get(owner),
    personOwner: personSettingsOwner,
    botOwner: (bot) => effectiveBotOwner(bot),
    saveInstallation: (next) => {
      saveConfig({ summaryModel: next });
      cfg.summaryModel = next;
    },
    savePerson: (owner, next) => personSettings.setSummaryModel(owner, next),
    offered: (owner) => summaryWritersForViewer(getLeafHost(), owner),
    assigned: (value) => !hostedModels || hostedModels.allows(value),
    policyRefusal: (instanceId) => {
      const live = registry.get(instanceId);
      return live ? policyModelRefusal(live) : undefined;
    },
    instance: (instanceId) => registry.get(instanceId),
    book: bookedOneShot,
    replies: (threadId) => store.activePath(threadId),
    patchReply: (threadId, id, patch) => store.patchMessage(threadId, id, patch),
  });
  return summaryTasks;
}

export function buildPersonAboutMe({
  createPersonAboutMe, IDENTITY, localPrincipalId, cfg, saveConfig, loadConfig, broadcast, configStatus,
  personSettings,
}: Record<string, any>) {
  // their bots learn.
  const personAboutMe = createPersonAboutMe({
    organization: () => IDENTITY.kind === "perspicax",
    localPrincipalId: () => localPrincipalId(),
    operator: {
      read: () => cfg.profile?.aboutMe ?? "",
      save: (aboutMe) => {
        saveConfig({ profile: { ...cfg.profile, aboutMe } });
        Object.assign(cfg, loadConfig());
        broadcast({ kind: "config", ...configStatus() });
      },
    },
    people: {
      read: (principalId) => personSettings.get(principalId).aboutMe ?? "",
      save: (principalId, aboutMe) => {
        personSettings.setAboutMe(principalId, aboutMe);
        // each stream gets its own person's About me (configForPerson), so an
        // open Settings sees what the person's bot just learned
        broadcast({ kind: "config", ...configStatus() });
      },
    },
  });
  return personAboutMe;
}

export function buildPluginMarketplaces({
  PluginMarketplaces, DATA_DIR, githubGitEnvironment, githubCredentialsFor, pluginMarketplacePolicy,
  installationCapabilityStore,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // bot's token for it first (BotPlugins.cloneEnvironment).
  const pluginMarketplaces = new PluginMarketplaces({
    dataDir: DATA_DIR,
    gitEnvironment: (actor) => githubGitEnvironment(githubCredentialsFor(actor)[0]?.token),
    policy: pluginMarketplacePolicy,
    inUse: (name) => [...liveDeps.botPlugins.botsUsing(name), ...liveDeps.personalPlugins.botsUsing(name).map((id) => `person:${id}`)],
    installationStore: {
      hasMigrated: (sourceId) => {
        try { return installationCapabilityStore.hasMigrated(sourceId); } catch { return false; }
      },
      readMarketplaces: () => {
        const document = installationCapabilityStore.read();
        return {
          version: 1,
          marketplaces: document.marketplaces.marketplaces,
          installed: document.marketplaces.installed
        };
      },
      writeMarketplaces: (state) => {
        const document = installationCapabilityStore.read();
        document.marketplaces = {
          version: 1,
          marketplaces: state.marketplaces as Record<string, unknown>,
          installed: state.installed as Record<string, unknown>
        };
        installationCapabilityStore.write(document);
      }
    }
  });
  return pluginMarketplaces;
}

export function buildDefaultInstalls({
  DefaultInstalls, DATA_DIR, IDENTITY, principals, personalPlugins, personalSkills, pluginMarketplaces,
  marketplaceVisibleTo, skillsLibraryEnabled, cfg, listLibrarySkills, readLibrarySkillFile, librarySkillFolder,
  listFolderFiles, readFileSync, join, installLibrarySkill, scanSkillText,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // (server/org/default-installs.ts). The person turns each on or removes it.
  const defaultInstalls = new DefaultInstalls({
    dataDir: DATA_DIR,
    people: () => {
      if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxDirectory) return [];
      return liveDeps.perspicaxDirectory.people().flatMap((person) => {
        if (person.status !== "active" || !person.default_installs?.length) return [];
        const principal = principals.bySubject(IDENTITY.issuer, person.sub);
        return principal ? [{ principalId: principal.id, entries: person.default_installs }] : [];
      });
    },
    has: (principalId, entry) => entry.kind === "plugin"
      ? personalPlugins.listPlugins(principalId).some((plugin) => plugin.marketplace === entry.source && plugin.name === entry.name)
      : personalSkills.list(principalId).some((skill) => skill.name === entry.name),
    installPlugin: async (principalId, marketplace, plugin) => {
      const record = pluginMarketplaces.record(marketplace);
      if (!record) throw Object.assign(new Error("marketplace not connected"), { code: "marketplace_not_connected" });
      if (!marketplaceVisibleTo(record, { principal: principalId })) throw Object.assign(new Error("marketplace not shared"), { code: "marketplace_private" });
      await personalPlugins.install(principalId, { marketplace, plugin }, principalId, { enabled: false });
    },
    installSkill: async (principalId, name) => {
      if (!skillsLibraryEnabled(cfg)) throw Object.assign(new Error("skills library off"), { code: "library_off" });
      const listed = listLibrarySkills().find((skill) => skill.name === name);
      const text = listed ? readLibrarySkillFile(name) : null;
      if (!listed || text === null) throw Object.assign(new Error("not in the library"), { code: "not_in_library" });
      const folder = librarySkillFolder(name);
      const files = folder ? listFolderFiles(folder).map((file) => ({ path: file.path, content: readFileSync(join(folder, file.path)) })) : [];
      // Not referenced: in their library, switched off until they turn it on.
      const result = installLibrarySkill({
        name, description: listed.description, instructions: text, source: listed.source || `org:${name}`,
        warnings: scanSkillText(text), reviewState: "disabled", ...(files.length ? { files } : {}), root: personalSkills.root(principalId),
      });
      if ("error" in result) throw Object.assign(new Error(result.error), { code: "skill_refused" });
    },
    log: (line) => console.log(line),
  });
  return defaultInstalls;
}

export function buildPageReaderConnectors({
  IDENTITY, localPrincipalId, pageReaderBot, approvalOwnerId, customRules, pageActVerdict, store,
  autoAnswerStepUp, serverHome, ruleProductsOf, appendDecision, DATA_DIR,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // object: one verdict, one journal.
  const pageReaderConnectors = {
    principal: (viewer: { principalId?: string }) => (IDENTITY.kind === "perspicax" ? viewer.principalId ?? "" : localPrincipalId()).trim().toLowerCase(),
    accounts: (principalId: string) => liveDeps.connectorRegistry.accounts(principalId),
    hub: () => liveDeps.connectorHub,
    verdict: (viewer: { principalId?: string }, call: { tool: string; mcpTool: string; summary: string; input: string; readOnly: boolean }) => {
      const bot = pageReaderBot(viewer);
      const reader = bot ? approvalOwnerId(bot, bot.threadId) : (viewer.principalId ?? "").trim().toLowerCase();
      const rules = reader || bot ? customRules.rulesOf(reader, bot?.id) : customRules.orgRules().filter((rule) => rule.enabled);
      return pageActVerdict({
        rules,
        call: { tool: call.tool, mcpTool: call.mcpTool, summary: call.summary, input: call.input, hints: { readOnly: call.readOnly } },
        botId: bot?.id ?? "",
        level: bot ? (0, liveDeps.approvalModeForTurn)(store.projectBotForTask(bot.id, bot.threadId) ?? bot, false, bot.threadId) : undefined,
        keyed: bot ? autoAnswerStepUp(bot, bot.threadId, { tool: call.mcpTool, summary: call.summary }).length > 0 : false,
        home: serverHome(),
        context: bot ? ruleProductsOf(bot.id) : {},
      });
    },
    journal: ({ viewer, pageId, mcpTool, summary, decision, source }: { viewer: { principalId?: string; computerOwner?: boolean }; pageId: string; mcpTool: string; summary: string; decision: "auto-approved" | "user-approved" | "auto-denied"; source: "connector-read" | "full-access" | "user" | "custom-rule" | "custom-rule-deny" | "publication" }) => {
      const bot = pageReaderBot(viewer);
      appendDecision(DATA_DIR, { threadId: bot?.threadId ?? `page:${pageId}`, ...(bot ? { botId: bot.id, botName: bot.name } : {}), tool: mcpTool, summary: `A page: ${summary}`, decision, source });
    },
  };
  return pageReaderConnectors;
}

export function buildPublishedPageRouteDeps({
  withCommonDomain, publishedPages, pagesSeparation, IDENTITY, computerOwner, publishedPageOrigin,
  publicLinkReachable, pageReaderFor, isBotActSession, orgAdminCaller, callerCan, mayActOnPerson,
  appendAdminAction, DATA_DIR, adminActorFor, redactSecretsInText, principals, store, authzViewerFromId,
  canOnBot, botFacts, effectiveBotOwner, ownerOrAdminOf, pageThreadName, pageLive, pageSessions, summarize,
  notify, pageOwnerActive,
}: Record<string, any>) {
  const publishedPageRouteDeps: PublishedPageRouteDeps = {
    pages: withCommonDomain(publishedPages, () => pagesSeparation()),
    owner: (auth) => IDENTITY.kind === "perspicax" && auth.kind === "session" ? auth.session.principalId?.trim() || undefined : undefined,
    isPerson: (auth) => IDENTITY.kind === "perspicax"
      ? auth.kind === "session" && Boolean(auth.session.principalId?.trim())
      : computerOwner(auth),
    origin: publishedPageOrigin,
    reachable: publicLinkReachable,
    // Revoke for organization admins (audited); on a one-person server its owner.
    mayConsentActions: (auth) => !!pageReaderFor(auth) && !(auth.kind === "session" && isBotActSession(auth.session)),
    isAdmin: (auth) => IDENTITY.kind === "perspicax" ? orgAdminCaller(auth) || callerCan(auth, "people.manage") : computerOwner(auth),
    mayActOn: (auth, owner) => IDENTITY.kind !== "perspicax" || mayActOnPerson(auth, owner),
    audit: (auth, req, row) => appendAdminAction(DATA_DIR, { category: "security", ...row, actor: adminActorFor(auth, req) }),
    // a person's own edit loses secret-shaped text, as a bot's proposal does
    redact: redactSecretsInText,
    // annotations from the reader's bar: the signed-in reader, as a reading
    // link sees them (publishedPageViewer), and the names in a page's threads
    reader: (auth) => pageReaderFor(auth),
    teamsOf: (principalId) => IDENTITY.kind === "perspicax" ? (principals.byId(principalId)?.teams ?? []).map((team) => team.id) : [],
    // #3128: a page shared in a bot's Library: who uses the bot reads it, its
    // creator and the bot's owner remove it
    mayUseBot: (principalId, botId) => {
      if (IDENTITY.kind !== "perspicax") return false;
      const bot = store.bot(botId);
      const viewer = authzViewerFromId(principalId);
      return Boolean(bot && viewer && canOnBot(viewer, "bot.use", botFacts(bot)));
    },
    mayRemoveShared: (auth, page) => {
      const bot = store.bot(page.botId);
      const who = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() : undefined;
      return Boolean(bot && who && (who === (page.ownerId ?? "").toLowerCase() || who === effectiveBotOwner(bot).toLowerCase() || ownerOrAdminOf(auth, bot)));
    },
    personName: (principalId) => pageThreadName(principalId),
    names: (ids) => Object.fromEntries(ids.map((id) => [id, pageThreadName(id)])),
    live: pageLive, sessions: pageSessions,
    // someone else commented: the page's person hears it (Annotate)
    onComment: ({ page, by, text, reply }) => {
      const bot = store.bot(page.botId);
      const who = pageThreadName(by) || "Someone";
      const title = summarize(page.title ?? page.versions.at(-1)?.title ?? "", 60);
      notify({
        kind: "page-comment", botId: page.botId, botName: bot?.name ?? "", threadId: page.threadId,
        title: reply ? `${who} replied on “${title}”` : `${who} commented on “${title}”`,
        body: summarize(text),
        ...(page.ownerId ? { audience: [page.ownerId] } : {})
      });
    },
    ownerActive: pageOwnerActive
  };
  return publishedPageRouteDeps;
}

export function buildEngineLogins({
  IDENTITY, PrincipalEngineLogins, DATA_DIR, instanceConfigs, cfg, loginCliFor, registry, recordAchievements,
  LOGIN_ENGINE_LABEL, reportBackgroundError, eraseSignedInRefusal, retireConnectorHosts,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** Slice 4 (D10): each person's own engine sign-ins, organization mode. */
  const engineLogins = IDENTITY.kind === "perspicax"
    ? new PrincipalEngineLogins({
      dataDir: DATA_DIR,
      instance: (instanceId) => {
        const entry = instanceConfigs(cfg)[instanceId];
        if (!entry) return null;
        const configured = (entry.config as { cli?: unknown } | undefined)?.cli;
        const cli = loginCliFor(entry.driver, configured, registry.cliTarget(instanceId)?.cli);
        return { driver: entry.driver, cli, environment: entry.environment ?? {} };
      },
      onClaudeLinked: (person) => {
        recordAchievements(person, [{ type: "claude.linked" }]);
        // #1533: the connectors box reads the new sign-in, not the cached refusal
        liveDeps.claudeAiInventory.forget(`person:${person}`);
        (0, liveDeps.resumeEngineReconnectForPerson)(person, "Claude");
      },
      onEngineSignedIn: (person, driver) => {
        const engineName = LOGIN_ENGINE_LABEL[driver as LoginDriver] ?? driver;
        (0, liveDeps.resumeEngineReconnectForPerson)(person, engineName);
      },
      // #3344: the person's connector registry follows their sign-ins
      onConnectorAccountChanged: (person, change) => {
        void liveDeps.connectorRegistry.followSignIn(person, change).catch(reportBackgroundError);
      },
      // #3357: a warm connector host never outlives the sign-in it started on.
      // Only that account's, and only on a real change (never a reach probe);
      // a call still running finishes with its real result.
      onSignInChanged: (person, change) => {
        eraseSignedInRefusal(person, change, liveDeps.refusalAccount);
        void retireConnectorHosts(liveDeps.connectorHub, liveDeps.connectorRegistry, person, change).catch(reportBackgroundError);
      }
    })
    : null;
  return engineLogins;
}

export function buildApprovalModeForTurn({
  approvalModeFor, turnApprovalLevel, orgDeniesFull, memberOwnedInOrg, memberTurnLevel,
  memberAutoApprovalAllowed, cfg, cloudGuestDriven, botmailConfined, supportsApprovalMode,
}: Record<string, any>) {
  /** Defense in depth for hand-edited/corrupt durable records: elevated
   * approval semantics require an implemented provider mapping. The trusted transition enforces
   * this too, but no provider dispatch or later permission callback relies on
   * persistence having been produced exclusively by that route. Delegation
   * uses the receiving bot's grant, never the sender's (approvalModeForOrigin) —
   * with one deliberate exception: a Primary Bot's level flows down to the
   * threads it delegates (delegatedLevel), so the level the person gave the
   * Primary Bot covers the work the Primary Bot hands out. */
  const approvalModeForTurn = (bot: BotRecord, peerInitiated = false, threadId = bot.threadId): ApprovalMode => {
    // Organization server: Full runs as Full only while the organization
    // allows it and the bot's current owner confirmed it (org-full-access.ts).
    // A member's bot: Custom stays Ask, and Auto or Auto-accept edits only
    // while the organization allows them (member-auto-approval.ts). A guest's
    // turn on a Cloud home runs in Ask. Nothing else moves the bot's level,
    // whatever starts the turn (#4200, server/approvals/turn-level.ts).
    const stored = approvalModeFor(bot);
    return turnApprovalLevel({
      level: stored,
      orgDeniesFull: stored === "full" && orgDeniesFull(bot),
      memberOwned: memberOwnedInOrg(bot),
      memberLevelAllowed: memberTurnLevel(stored, memberAutoApprovalAllowed(cfg.organization)) === stored,
      guest: cloudGuestDriven(threadId),
      mail: botmailConfined(threadId), unproven: botmailConfined.asks(threadId),
      peerInitiated,
      engineRuns: (mode) => supportsApprovalMode(bot.modelSelection, mode),
    });
  };
  return approvalModeForTurn;
}
