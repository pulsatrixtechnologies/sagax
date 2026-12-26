// @ts-nocheck
import type { PublishedPageRouteDeps } from "../routes/published-pages.ts";

export function buildDataSheets({ DataSheetRegistry, broadcast, dataFrameAudience, dataEngine, DataFailure }: Record<string, any>) {
  // so a person never reads the tables another person loaded on a shared bot.
  const dataSheets = new DataSheetRegistry({
    broadcast: (frame, scopeKey) => broadcast({ ...frame, ...dataFrameAudience(scopeKey) }),
    dropResult: async (scopeKey, name) => {
      if (dataEngine.unavailable() !== null) return;
      // a binding found but failing to load (#3539) drops nothing, as a missing one
      let database;
      try { database = await dataEngine.forBot(scopeKey); } catch (error) { if (error instanceof DataFailure) return; throw error; }
      await database.dropResult(name);
    }
  });
  return dataSheets;
}

export function buildComputerControl({
  ComputerControl, SHARED_LOCAL_VM_CONTROL_KEY, botComputerControlKey, inheritedTeamComputer,
  computerControlRevision, postDesktopPrivateMessage, broadcast,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const computerControl = new ComputerControl((key, snapshot) => {
    const members = key === SHARED_LOCAL_VM_CONTROL_KEY
      ? liveDeps.store.bots.filter(bot => botComputerControlKey(bot) === key).map(bot => bot.id)
      : key.startsWith("computer_")
      ? liveDeps.store.bots.filter(bot => inheritedTeamComputer(bot)?.id === key.slice("computer_".length)).map(bot => bot.id)
      : [key];
    for (const botId of members) {
    computerControlRevision.set(botId, (computerControlRevision.get(botId) ?? 0) + 1);
    // One-way, fail-closed mirror into the Electron process that owns the
    // native browser. Never send release: a loopback caller can influence the
    // server record, while only the trusted Browser panel may clear Electron's
    // local gate after its server-first release succeeds.
    if (snapshot.held && /^[A-Za-z0-9_-]{1,120}$/.test(botId)) {
      postDesktopPrivateMessage({ type: "openmausbot:browser-control", botId, held: true });
    }
    broadcast({ kind: "computer-control", botId, held: snapshot.held, helpReason: snapshot.helpReason, ...(snapshot.help ? { help: snapshot.help } : {}) });
    }
  });
  return computerControl;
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

export function buildMcpServersHost({
  createMcpServersHost, DATA_DIR, cfg, persistMcpServers, store, managedPolicy, notify, buildNoticeNotification,
  registry, HOSTED_WORKSPACE, mcpOAuth, vaultKeyRead,
}: Record<string, any>) {
  /** Mount bot-owned MCP servers and skip those that fail to start.
   * Boxed on a hosted workspace (Cloud); on desktop every bot reaches every folder. */
  const mcpServersHost = createMcpServersHost({
    dataDir: DATA_DIR,
    cfg: () => cfg,
    persist: persistMcpServers,
    bots: () => store.bots,
    policy: (servers) => managedPolicy.filterMcp(servers),
    tell: (text, about) => notify(buildNoticeNotification(about, store.bot(about.id)?.threadId ?? "", text)),
    startsServers: (botId) => {
      const bot = store.bot(botId);
      return Boolean(bot && registry.get(bot.modelSelection.instanceId)?.adapter.capabilities.customMcp === true);
    },
    boxed: () => HOSTED_WORKSPACE,
    forgetSignIn: (name) => mcpOAuth.forget(name),
    vaultKeys: { read: vaultKeyRead },
  });
  return mcpServersHost;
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

export function buildGithubConnect({
  GithubConnect, githubClientId, personGithub, githubReplaced, personConnections, syncGithubToSandbox,
  reportBackgroundError, githubConnectCards,
}: Record<string, any>) {
  const githubConnect = new GithubConnect({
    clientId: githubClientId,
    current: (principalId) => personGithub(principalId),
    save: (principalId, connection) => {
      // The connection a new one replaces: its token in the server environment is Sagax's too.
      const before = personGithub(principalId);
      if (connection && before && before.token !== connection.token) githubReplaced.set(principalId, before);
      personConnections.setGithub(principalId, connection);
    },
    onConnected: (principalId, connection) => {
      const previous = githubReplaced.get(principalId);
      githubReplaced.delete(principalId);
      void syncGithubToSandbox(principalId, connection, undefined, previous).catch(reportBackgroundError);
      githubConnectCards.settle(principalId, { state: "connected", login: connection.login });
    },
    onFlowEnded: (principalId, outcome) => githubConnectCards.settle(principalId, outcome)
  });
  return githubConnect;
}

export function buildMarketplaceCredentials({ migrateGithubCredentials, githubCredentials, usableCredential, credentialOwner }: Record<string, any>) {
  /** The marketplaces' side of the list for server/bots/bot-plugins.ts: each
   * marketplace's pick of a credential, and what read it last. */
  const marketplaceCredentials = {
    get: (scope: string, source: string) => { migrateGithubCredentials(); return githubCredentials.get(scope, source); },
    chosen: (scope: string, source: string) => { migrateGithubCredentials(); return githubCredentials.chosenSecret(scope, source); },
    choose: (scope: string, source: string, credential: string | null) => githubCredentials.choose(scope, source, credential),
    usable: (credential: string, actor: string | undefined) => usableCredential(credential, actor),
    noteUsed: (scope: string, source: string, used: { via: "person" | "credential" | "none"; credential?: string; login?: string }) => githubCredentials.noteUsed(scope, source, used),
    describe: (scope: string, source: string, viewer: string | undefined) => githubCredentials.describe(scope, source, credentialOwner(viewer) ?? ""),
    remove: (scope: string, source: string) => { migrateGithubCredentials(); return githubCredentials.unpick(scope, source); },
    sourcesFor: (scope: string) => { migrateGithubCredentials(); return githubCredentials.sourcesFor(scope); },
    forgetBot: (scope: string) => githubCredentials.forgetScope(scope)
  };
  return marketplaceCredentials;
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

export function buildBotPlugins({
  BotPlugins, DATA_DIR, pluginMarketplaces, botCapabilityStore, githubGitEnvironment, usablePersonGithub,
  githubCredentialsFor, marketplaceCredentials, pluginMarketplacePolicy,
}: Record<string, any>) {
  const botPlugins = new BotPlugins({
    dataDir: DATA_DIR,
    marketplaces: pluginMarketplaces,
    capabilityStore: botCapabilityStore,
    gitEnvironment: (actor) => githubGitEnvironment(usablePersonGithub(actor)?.token),
    credentials: ({ actor, source }) => githubCredentialsFor(actor, source.github?.owner),
    tokens: marketplaceCredentials,
    policy: pluginMarketplacePolicy
  });
  return botPlugins;
}

export function buildPersonalPlugins({
  BotPlugins, DATA_DIR, pluginMarketplaces, personalPluginStorage, personConnections, githubGitEnvironment,
  usablePersonGithub, githubCredentialsFor, marketplaceCredentials, pluginMarketplacePolicy,
}: Record<string, any>) {
  const personalPlugins = new BotPlugins({
    dataDir: DATA_DIR,
    marketplaces: pluginMarketplaces,
    updateScope: "me",
    storage: personalPluginStorage(DATA_DIR, personConnections),
    gitEnvironment: (actor) => githubGitEnvironment(usablePersonGithub(actor)?.token),
    credentials: ({ actor, source }) => githubCredentialsFor(actor, source.github?.owner),
    tokens: marketplaceCredentials,
    policy: pluginMarketplacePolicy
  });
  return personalPlugins;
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

export function buildOrgCapabilities({
  OrgCapabilities, DATA_DIR, IDENTITY, orgMemberActive, personConnections, createHash, orgCapabilityMarkets,
  SANDBOX_PLUGINS_DIR,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const orgCapabilities = new OrgCapabilities({
    dataDir: DATA_DIR,
    declarations: () => (IDENTITY.kind === "perspicax" ? liveDeps.perspicaxDirectory?.orgCapabilities() : undefined),
    flowNames: () => (IDENTITY.kind === "perspicax" ? liveDeps.perspicaxDirectory?.flowPlugins()?.plugins.map((plugin) => plugin.name) : undefined) ?? [],
    isMember: (principalId) => orgMemberActive(principalId),
    choices: (principalId) => personConnections.orgCapabilityChoices(principalId),
    fetchPlugin: async (source) => {
      const name = `org-${createHash("sha256").update(source.url.toLowerCase()).digest("hex").slice(0, 12)}`;
      await orgCapabilityMarkets.add({ source: source.url }, undefined, { name, visibility: "org" });
      const prepared = await orgCapabilityMarkets.prepare(name, source.plugin, undefined);
      if (source.version && prepared.version && prepared.version !== source.version) {
        throw new Error(`the marketplace offers version ${prepared.version}, not the declared ${source.version}`);
      }
      return prepared.dir;
    },
    sandboxRoot: SANDBOX_PLUGINS_DIR
  });
  return orgCapabilities;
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

export function buildPAGES_ORIGIN() {
  /** SAGAX_PAGES_ORIGIN: a separate origin for the page frames. Read once at
   * start. Used only when this app's own public origin is known and differs
   * from it (the frames' only allowed ancestor); pagesSeparation() checks that
   * on each request, since the custom domain can change. Whether used or not,
   * that host never serves the app (handlePagesOriginRequest). */
  const PAGES_ORIGIN = (() => {
    const raw = process.env.SAGAX_PAGES_ORIGIN?.trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.pathname === "/" && !parsed.search && !parsed.username) return parsed;
    } catch { /* reported below */ }
    console.warn("published pages: SAGAX_PAGES_ORIGIN is ignored (an http(s) origin with no path, such as https://pages.example.com)");
    return null;
  })();
  return PAGES_ORIGIN;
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

export function buildDelegatedLevel({
  createDelegatedLevel, store, sourceApprovalMode, approvalModeForTurn, registry, cloudGuestDriven,
  memberOwnedInOrg, orgDeniesFull, memberAutoRefused, memberRoomTurnLevel, memberAutoApprovalAllowed, cfg,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** A Primary Bot's level flows down its delegation. The person set the
   * Primary Bot's level so its work runs that way; a teammate the Primary Bot brings in
   * starting at "Ask for approval" meant switching every such thread by hand,
   * all day, for the whole team. So a teammate a Primary Bot delegates to starts at
   * the Primary Bot's level for that work: Auto-accept edits, Approve for me or Full
   * access (delegatedApprovalMode: never lower than the teammate's own level,
   * capped at what its engine implements). Only a Primary Bot passes its level on —
   * an ordinary bot's delegation still uses the recipient's setting. Returns
   * null to keep the recipient's own level. */
  const delegatedLevel = createDelegatedLevel({
    store,
    node: (id) => liveDeps.coordinator.node(id),
    sourceLevel: sourceApprovalMode,
    turnLevel: approvalModeForTurn,
    driverKind: (bot) => registry.cliTarget(bot.modelSelection.instanceId)?.driverKind,
    guestDriven: cloudGuestDriven,
    recipientMemberOwned: (bot) => memberOwnedInOrg(bot) && orgDeniesFull(bot),
    memberAutoRefused: (bot, previous, next) => memberAutoRefused(bot, previous, next),
    memberRoomTurnLevel: (level) => memberRoomTurnLevel(level, memberAutoApprovalAllowed(cfg.organization)),
  });
  return delegatedLevel;
}

export function buildChannelTaskBlocked({ groupIsWorking, store, isPersistentQuestionCard }: Record<string, any>, liveDeps: Record<string, any>) {
  // Keep authorization at each ingress; no internal caller gains public admin scope.


  const channelTaskBlocked = (group: GroupRecord) =>
    groupIsWorking(group) ||
    store.groupTasks(group.id).some((task) =>
      store.messagesFor(task.threadId).some(
        (message) =>
          message.kind === "options" &&
          message.card?.requestId &&
          (!isPersistentQuestionCard(message.card) || liveDeps.runningTurnEngines.has(task.threadId)) &&
          !message.card.answered &&
          !message.card.dismissed && !message.card.expired,
      ),
    );
  return channelTaskBlocked;
}

export function buildMachineApprovals() {
  const machineApprovals = new Map<string, {
    threadId: string;
    requestId: string;
    tool: string;
    summary: string;
    behavior?: "allow" | "deny" | "answer";
    message?: string;
  }>();
  return machineApprovals;
}
