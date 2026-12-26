// @ts-nocheck

export function registerPersonProductsRoutes({
  ROUTES, createPersonProductsRoutes, personProductsLinked, readProductIcon, personProductsOwner,
  personProductsSubjectToken, personProducts,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createPersonProductsRoutes({
    organization: personProductsLinked, icon: (key) => readProductIcon(liveDeps.perspicaxDirectory && liveDeps.oidcRp?.serverOrigin(), key),
    person: personProductsOwner,
    subjectToken: personProductsSubjectToken,
    client: personProducts,
  }));
}

export function registerRecordCardsRoutes({
  ROUTES, createRecordCardsRoutes, personProductsLinked, personProductsOwner, personProductsSubjectToken,
  recordCards, customRules, personProducts, recordLinks, recordReadOrgRule, serverHome, languageOfRequest,
}: Record<string, any>) {
  ROUTES.push(createRecordCardsRoutes({
    organization: personProductsLinked,
    person: personProductsOwner,
    subjectToken: personProductsSubjectToken,
    client: recordCards,
    // only the organization's Refuse and Ask first rules, as for a bot's read of that product
    orgRule: async (principalId, token, ref, change) => {
      const rules = customRules.orgRules().filter((rule) => rule.enabled);
      if (!rules.length) return { kind: "none" };
      const listed = await personProducts.list(principalId, token);
      if (listed.ok) recordLinks.noteProducts(principalId, listed.products);
      const name = listed.ok ? listed.products.find((product) => product.id === ref.product)?.name : undefined;
      const read = recordReadOrgRule(rules, ref, name, serverHome());
      return change && read.kind !== "deny" ? recordReadOrgRule(rules, ref, name, serverHome(), change) : read;
    },
    language: languageOfRequest,
  }));
}

export function registerShapeAvatarGenerateRoutes({ ROUTES, createShapeAvatarGenerateRoutes, store, ownerOrAdminOf, shapeAvatarGenerator }: Record<string, any>) {
  ROUTES.push(createShapeAvatarGenerateRoutes({
    bot: (id) => {
      const bot = store.bot(id);
      return bot && !bot.hidden ? { id: bot.id } : undefined;
    },
    mayChange: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && ownerOrAdminOf(auth, bot!);
    },
    generate: shapeAvatarGenerator
  }));
}

export function registerMailSettingsRoutes({ ROUTES, createMailSettingsRoutes, IDENTITY, cfg, saveConfig, mailer, actorEmail }: Record<string, any>) {
  // identity_perspicax (Perspicax sends its mail).
  ROUTES.push(createMailSettingsRoutes({
    organization: IDENTITY.kind === "perspicax",
    saved: () => cfg.mail,
    save: (next) => {
      saveConfig({ mail: next });
      cfg.mail = next;
    },
    env: () => process.env,
    mailer,
    callerEmail: actorEmail
  }));
}

export function registerCredentialServesRoutes({
  ROUTES, createCredentialServesRoutes, sessionPrincipal, actorPrincipalId, voiceSpeakerOf, IDENTITY,
  buildCredentialServesFromDeps, credentialServesTextCandidates, personImageCredentials, imagePeople,
  imageKeyRefusals, voiceModeRoutes, engineLogins,
}: Record<string, any>) {
  ROUTES.push(createCredentialServesRoutes({
    build: async (auth) => {
      const principalId = (sessionPrincipal(auth as never) || actorPrincipalId(auth as never) || "").trim();
      const speaker = voiceSpeakerOf(principalId);
      const organization = IDENTITY.kind === "perspicax";
      return buildCredentialServesFromDeps({
        organization,
        textCandidates: () => credentialServesTextCandidates(principalId),
        imageEntries: async () => {
          const chain = await personImageCredentials(imagePeople, principalId || null);
          if (!Array.isArray(chain)) return { keys: [], heldForms: [] };
          const who = principalId || "solo";
          const ordered = imageKeyRefusals.order(who, chain);
          return {
            keys: ordered.map((entry) => ({
              source: entry.candidate.source,
              ...(entry.refused ? { refused: entry.refused } : {}),
            })),
            heldForms: [],
          };
        },
        voiceEntries: () => voiceModeRoutes.servesVoice(speaker),
        phoneEntries: () => voiceModeRoutes.servesVoice(speaker, { phoneLine: true }),
        connectorCandidates: () => {
          const signedIn = Boolean(principalId && engineLogins?.signedInAny(principalId, "grokAgent"));
          return signedIn
            ? [{ form: "personal-account" as const, via: "subscription", present: true, available: true, paid: false }]
            : [];
        },
      });
    },
  }));
}

export function registerListeningRoutes({ ROUTES, createListeningRoutes, listeningSessions, actorPrincipalId, voiceModeDeps, store, aiClientConversation }: Record<string, any>) {
  ROUTES.push(createListeningRoutes({
    sessions: listeningSessions,
    person: (auth) => actorPrincipalId(auth).trim().toLowerCase(),
    // the voice listen socket's rule: the named conversation when the person
    // may post to it, else their own; never an AI client's hidden one
    conversation: (auth, botId, threadId) => {
      const target = voiceModeDeps.target(auth, botId, threadId);
      if ("status" in target) return target;
      // never in a room, never an AI client's hidden conversation (#4100)
      if (store.groupByThread(target.threadId) || aiClientConversation(target.botId, target.threadId)) return { status: 404, error: "no such conversation" };
      return { botId: target.botId, threadId: target.threadId };
    },
  }));
}

export function registerClaudeArtifactRoutesGroup({
  ROUTES, createClaudeArtifactRoutes, claudeArtifactPrincipal, personClaudeArtifactCall,
  claudeArtifactSummaryCache, claudeArtifactTracked, store, channelFilterViewerId, authzViewerFromId, canOnBot,
  botFacts, botMainThread, botThreadReadable, acceptDirectSend, claudeArtifactSagaxCopyPrompt, languageOfRequest,
  claudeArtifactCopyPrompt, randomUUID, messageSender, usageTriggerFor, speakerFor, DirectSendRefused,
  createConnectorSetupRoutes, connectorSetupStore, probeFullDiskAccess, actorPrincipalId, IDENTITY,
  localPrincipalId, claudeAccountForPrincipal, claudeAiInventory,
}: Record<string, any>) {
  ROUTES.push(createClaudeArtifactRoutes({
    principalId: claudeArtifactPrincipal,
    call: personClaudeArtifactCall,
    cache: claudeArtifactSummaryCache(),
    tracked: claudeArtifactTracked(),
    copy: async (auth, botId, threadId, url, destination, wrote) => {
      const bot = store.bot(botId);
      if (!bot) return { status: 404, error: "unknown bot" };
      const viewerId = channelFilterViewerId(auth);
      const viewer = viewerId ? authzViewerFromId(viewerId) : undefined;
      if (viewerId && !(viewer && canOnBot(viewer, "bot.use", botFacts(bot)))) return { status: 403, error: "not your bot" };
      const thread = threadId ?? botMainThread(botId);
      if (!thread) return { status: 404, error: "no conversation" };
      if (destination === "sagax") {
        if (!store.taskByThread(botId, thread) || !botThreadReadable(bot, thread, viewerId, "thread.post") || store.groupByThread(thread)) {
          return { status: 404, error: "no such conversation" };
        }
        if (store.isConfidentialThread(thread)) return { status: 409, error: "Pages are not available in confidential conversations." };
      }
      try {
        await acceptDirectSend({
          botId, threadId: thread,
          text: destination === "sagax"
            ? claudeArtifactSagaxCopyPrompt(url, languageOfRequest(auth))
            : claudeArtifactCopyPrompt(url),
          sendId: randomUUID().replaceAll("-", ""),
          sender: messageSender(auth),
          trigger: usageTriggerFor(auth),
          speaker: speakerFor(auth),
          personPresent: true, ...wrote
        });
        return { ok: true };
      } catch (error) {
        if (error instanceof DirectSendRefused) return { status: error.status, error: error.message };
        throw error;
      }
    }
  }));

  // "Connect Microsoft Teams" cards (server/routes/connector-setup.ts): the
  // person who asked checks theirs; Claude's inventory is read again.
  ROUTES.push(createConnectorSetupRoutes({
    ...connectorSetupStore(),
    macAccess: () => probeFullDiskAccess() === "granted",
    principalId: (auth) => {
      if (auth.kind === "loopback" && auth.trust === "service") return undefined;
      return actorPrincipalId(auth) || (IDENTITY.kind === "solo" ? localPrincipalId() : undefined);
    },
    claudeConnectors: async (principalId) => {
      if (IDENTITY.kind === "solo" && principalId !== localPrincipalId().trim().toLowerCase()) return null;
      const account = claudeAccountForPrincipal(principalId);
      if ("unavailable" in account) return null;
      const inventory = await claudeAiInventory.read(account.key, { cli: account.cli, env: account.env }, true);
      return inventory.auth === "subscription" ? inventory.connectors : null;
    }
  }));
}

export function registerHarnessConnectorRoutes({
  ROUTES, createHarnessConnectorRoutes, adminOrDelegate, IDENTITY, managedPolicy, actorPrincipalId,
  localPrincipalId, orgAdminCaller, claudeAccountForPrincipal, claudeAiInventory, connectorRegistry,
  keyRunsTurns, orgOfferedEngines, registry, signInRecheck,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createHarnessConnectorRoutes({
    settingsDelegate: (auth) => adminOrDelegate(auth, "server.settings"),
    organization: IDENTITY.kind === "perspicax",
    restrictedByPolicy: () => managedPolicy.restrictsMcp(),
    principalFor: (auth) => {
      if (auth.kind === "loopback" && auth.trust === "service") return "";
      const id = actorPrincipalId(auth) || (IDENTITY.kind === "solo" ? localPrincipalId() : "");
      return id.trim().toLowerCase();
    },
    localPrincipalId,
    isAdmin: (auth) => (IDENTITY.kind === "perspicax" ? orgAdminCaller(auth) : true),
    claudeAccountFor: claudeAccountForPrincipal,
    inventory: claudeAiInventory,
    registry: connectorRegistry,
    keyServes: (principalId, provider) => IDENTITY.kind === "perspicax" && keyRunsTurns(orgOfferedEngines(registry.entries(), principalId).map((entry) => (0, liveDeps.myEngineAccess)?.(principalId, entry) ?? { driver: "", myTurns: "none" }), provider),
    onSignedOut: (principalId, instanceId) => { void signInRecheck?.refused(principalId, "claudeAgent", "primary", instanceId); }
  }));
}

export function registerHarnessCommandRoutes({
  ROUTES, createHarnessCommandRoutes, harnessCommands, store, actorPrincipalId, harnessCommandSpeaker, IDENTITY,
  channelViewerId, groupVisible, groupPostAllowed, harnessCommandSource, authzViewerFromId, canOnBot, botFacts,
  botThreadReadable, viewerThreadOf,
}: Record<string, any>) {
  ROUTES.push(createHarnessCommandRoutes({
    catalog: harnessCommands,
    sourceFor: (auth, botId, threadId, groupId) => {
      const bot = store.bot(botId);
      if (!bot) return { status: 404, error: "no such bot" };
      const viewerId = actorPrincipalId(auth);
      const speaker = harnessCommandSpeaker(auth);
      if (groupId) {
        // A member of a group the caller posts in: its commands for that group.
        // Listing starts the engine (a CLI run on the caller's subscription),
        // so it takes channel.post like the send does, not only channel.read.
        const group = store.group(groupId);
        if (!group || group.peopleDm || !group.memberIds.includes(bot.id)) return { status: 404, error: "no such group" };
        if (IDENTITY.kind === "perspicax") {
          const channelViewer = channelViewerId(auth);
          if (!groupVisible(group, channelViewer)) return { status: 404, error: "no such group" };
          if (!groupPostAllowed(group, channelViewer)) return { status: 403, error: "you may read this channel, not post in it" };
        }
        const groupThread = threadId ?? group.threadId;
        const ownsThread = group.dm ? group.threadId === groupThread : Boolean(store.groupTaskByThread(group.id, groupThread));
        if (!ownsThread) return { status: 404, error: "no such conversation" };
        return harnessCommandSource(bot, groupThread, { group, speaker });
      }
      if (threadId && !store.taskByThread(bot.id, threadId)) return { status: 404, error: "no such conversation" };
      if (IDENTITY.kind === "perspicax") {
        const viewer = authzViewerFromId(viewerId);
        if (!viewer || !canOnBot(viewer, "bot.use", botFacts(bot))) return { status: 404, error: "no such bot" };
        if (threadId && !botThreadReadable(bot, threadId, viewerId, "thread.post")) return { status: 404, error: "no such conversation" };
      }
      return harnessCommandSource(bot, threadId ?? (IDENTITY.kind === "perspicax" ? viewerThreadOf(bot, viewerId) : bot.threadId), { speaker });
    }
  }));
}

export function registerBotCatalogRoutes({
  ROUTES, createBotCatalogRoutes, IDENTITY, store, isSurfaceBot, effectiveBotOwner, actorPrincipalId,
  orgAdminCaller, botCreationAllowed, callerBotsReadOnly, callerCan, authzViewerFor, viewerBotLevel, adminPerson,
  parseMemoryEntries, readMemoryDoc, MEMORY_INDEX, memoryEntryExpired, CATALOG_MEMORY_MAX, listBotSkills,
  broadcast, publicBot, orgBotsDeps, memberImportReset, parseStoredMcpServer, cfg, isRemoteMcpServer,
  appendAdminAction, DATA_DIR, orgAuditActor, decisionActorFor,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createBotCatalogRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    // lot S1: a surface bot is in no catalogue
    bots: () => store.bots.filter((bot) => !isSurfaceBot(bot)).map((bot) => ({
      id: bot.id,
      name: bot.name,
      title: bot.title ?? "",
      description: bot.description ?? "",
      look: {
        color: bot.color,
        ...(bot.mascotExpression !== undefined ? { mascotExpression: bot.mascotExpression } : {}),
        ...(bot.mascotBody !== undefined ? { mascotBody: bot.mascotBody } : {}),
        ...(bot.mascotSkin !== undefined ? { mascotSkin: bot.mascotSkin } : {}),
        ...(bot.mascotLook !== undefined ? { mascotLook: bot.mascotLook } : {}),
        avatarUrl: bot.avatarUrl ?? null,
        ...(bot.avatarCrop ? { avatarCrop: bot.avatarCrop } : {})
      },
      ownerPrincipalId: effectiveBotOwner(bot),
      archived: bot.hidden === true,
      primary: bot.chiefOfStaff === true,
      ...(bot.catalog?.published ? { catalog: bot.catalog } : {})
    })),
    viewer: (auth) => {
      const principalId = actorPrincipalId(auth);
      if (!principalId) return null;
      return { principalId, admin: orgAdminCaller(auth), canCreate: botCreationAllowed(auth), botsReadOnly: callerBotsReadOnly(auth), feature: callerCan(auth, "bots.catalogFeature") };
    },
    level: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      // The operator at this computer holds every bot; the catalogue still
      // calls "mine" only the bots they own on an organization server.
      if (IDENTITY.kind === "perspicax" && !authzViewerFor(auth)) return effectiveBotOwner(bot) === actorPrincipalId(auth) ? "owner" : null;
      return viewerBotLevel(auth, bot);
    },
    personName: (principalId) => adminPerson(principalId).name,
    detail: (botId, options) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      let memories: string[] | null = null;
      if (options.memories) {
        memories = [];
        if (bot.memoryEnabled !== false) {
          const today = new Date().toISOString().slice(0, 10);
          try {
            memories = parseMemoryEntries(readMemoryDoc(bot.id, MEMORY_INDEX).text)
              .filter((entry) => !entry.struck && !memoryEntryExpired(entry, today) && entry.body)
              .map((entry) => entry.body)
              .slice(0, CATALOG_MEMORY_MAX);
          } catch {
            memories = [];
          }
        }
      }
      return {
        soul: bot.soul ?? "",
        memories,
        skills: listBotSkills(bot).filter((skill) => skill.enabled).map((skill) => ({ name: skill.name, description: skill.description ?? "" })),
        routines: (liveDeps.routines?.listRoutines() ?? []).filter((routine) => routine.botId === bot.id)
          .map((routine) => ({ name: routine.name, schedule: routine.schedule, enabled: routine.enabled })),
        integrations: [
          ...(bot.mcpServers ?? []).map((name) => ({ name, kind: "mcp" as const })),
          ...(bot.browser ? [{ name: "browser", kind: "browser" as const }] : []),
        ]
      };
    },
    setListing: (botId, listing) => {
      const bot = store.bot(botId);
      if (!bot) return;
      store.patchBot(botId, { catalog: listing ?? undefined });
      const current = store.bot(botId);
      if (current) broadcast({ kind: "bot", bot: publicBot(current) });
    },
    clone: async (botId, input) => {
      const id = await orgBotsDeps.clone(botId, { ownerPrincipalId: input.ownerPrincipalId, ...(input.name ? { name: input.name } : {}) });
      const source = store.bot(botId);
      // Account roles never travel with a bot. A member's copy goes back to
      // member defaults for where it runs and what it reaches on the host (an
      // admin's keeps the source's settings).
      store.patchBot(id, {
        // 2026-10-26: a copy of the person's own bot keeps its remote
        // MCP servers; a stdio one runs on the organization's server
        ...(input.asMember ? memberImportReset(input.ownSource ? {
          mcpServers: source?.mcpServers ?? [],
          remote: (name) => {
            const parsed = parseStoredMcpServer(name, cfg.mcpServers?.[name]);
            return parsed.ok && isRemoteMcpServer(parsed.server);
          }
        } : undefined) : {})
      });
      const current = store.bot(id);
      if (current) broadcast({ kind: "bot", bot: publicBot(current) });
      return id;
    },
    audit: (auth, row) => {
      appendAdminAction(DATA_DIR, {
        category: "bot",
        ...row,
        actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
      });
    }
  }));
}

export function registerBotZipRoutes({
  ROUTES, createBotZipRoutes, botZipHost, join, DATA_DIR, botZipAccess, creatingBotOwnerId, botCreationAllowed,
  callerBotsReadOnly, IDENTITY, orgAdminCaller, appendAdminAction, orgAuditActor, decisionActorFor, store,
  broadcast, publicBot, xaiMarketplace,
}: Record<string, any>) {
  ROUTES.push(createBotZipRoutes({
    host: botZipHost,
    stagingDir: join(DATA_DIR, "tmp", "bot-imports"),
    mayExport: botZipAccess.mayExport,
    reads: botZipAccess.reads,
    projects: botZipAccess.projects,
    importer: (auth) => {
      const principalId = creatingBotOwnerId(auth);
      if (auth.kind === "session" && !principalId) return null;
      return {
        principalId: principalId || undefined,
        key: principalId || "local",
        canCreate: botCreationAllowed(auth) && !callerBotsReadOnly(auth),
        asMember: IDENTITY.kind === "perspicax" && !orgAdminCaller(auth)
      };
    },
    audit: (auth, row) => {
      appendAdminAction(DATA_DIR, {
        category: "bot",
        ...row,
        actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
      });
    },
    imported: (botId) => {
      const bot = store.bot(botId);
      if (bot) broadcast({ kind: "bot", bot: publicBot(bot) });
    },
    wireBot: (botId) => {
      const bot = store.bot(botId);
      return bot ? publicBot(bot) : undefined;
    },
    xaiMarketplaceBot: async (slug) => (await xaiMarketplace.bot(slug)).bot
  }));
}
