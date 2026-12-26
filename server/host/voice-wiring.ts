// @ts-nocheck

export function buildVideoGenerations({
  VideoGenerations, videoJobsDir, createXaiVideoProvider, videoFixtureUrl, videoScopeValid, VideoJobError,
  providerAccountOwner, videoCredential, IDENTITY, providerAccounts, orgXaiMediaGiven, cfg, readAtRestSync,
  noteAtRestWrite, openGeneratedVideo, mediaProxyPolicyFromEnv, saveFile, generatedMp4Chunks, store,
  threadFileId, videoStatusRow, languageOfPerson,
}: Record<string, any>) {
  const videoGenerations = new VideoGenerations({
    dir: videoJobsDir,
    provider: createXaiVideoProvider(videoFixtureUrl ? { baseUrl: videoFixtureUrl } : {}),
    valid: videoScopeValid,
    credential: async (scope, payer) => {
      if (!videoScopeValid(scope)) throw new VideoJobError("This conversation or its person is no longer available.", 404);
      const owner = providerAccountOwner(scope.principalId);
      return videoCredential({
        organization: IDENTITY.kind === "perspicax",
        personal: () => owner ? providerAccounts.resolve(owner, "xai") : Promise.resolve({ ok: false, error: "user_inactive" }),
        solo: () => providerAccounts.key(undefined, "xai"),
        organizationAllowed: () => orgXaiMediaGiven("image", scope.principalId),
        organizationKey: () => cfg.xai?.key
      }, payer);
    },
    read: path => readAtRestSync(path).toString("utf8"),
    written: (path, job) => noteAtRestWrite(path, { thread: job.scope.threadId }),
    save: async (url, job, signal) => {
      const upstream = await openGeneratedVideo(url, signal, videoFixtureUrl ? { policy: mediaProxyPolicyFromEnv({ SAGAX_MEDIA_PROXY_ALLOW_HOSTS: "127.0.0.1" }) } : {});
      try {
        const saved = await saveFile(generatedMp4Chunks(upstream, signal), "Generated video.mp4", "video/mp4", {
          uploadId: job.id, owner: job.scope.principalId,
          ...(upstream.headers["content-length"] ? { expectedBytes: Number(upstream.headers["content-length"]) } : {})
        });
        return { ...saved, mime: "video/mp4" };
      } finally { upstream.destroy(); }
    },
    // The MP4 takes the place of the job's status row, so the person sees one
    // row go from progress to the video. Idempotent by saved path.
    publish: job => {
      if (!videoScopeValid(job.scope)) throw new VideoJobError("This conversation or its person is no longer available.", 404);
      const bot = store.bot(job.scope.botId)!;
      const messages = store.activePath(job.scope.threadId);
      const attachments = [{ kind: "file" as const, path: job.saved.path, name: job.saved.name, mime: job.saved.mime }];
      const existing = messages.find(message => message.role === "bot" && message.attachments?.some(file => file.path === job.saved.path));
      const statusRow = !existing && job.messageId ? messages.find(message => message.id === job.messageId) : undefined;
      const message = existing
        ?? (statusRow ? store.patchMessage(job.scope.threadId, statusRow.id, { kind: "text", text: "", widget: undefined, attachments }) : null)
        ?? store.appendMessage(job.scope.threadId, {
          role: "bot", kind: "text", text: "", attachments,
          ...(store.groupByThread(job.scope.threadId) ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {})
        });
      return `/api/threads/${job.scope.threadId}/files/${threadFileId(message.id, job.saved.path)}`;
    },
    // Progress, Stop and failure receipts in the conversation itself: the
    // person never has to ask the bot whether a video is still coming.
    show: job => {
      if (!videoScopeValid(job.scope)) return undefined;
      const bot = store.bot(job.scope.botId);
      if (!bot) return undefined;
      const row = videoStatusRow(job, languageOfPerson(job.scope.principalId === "solo" ? null : job.scope.principalId));
      const room = store.groupByThread(job.scope.threadId);
      const shape = room
        ? { kind: "text" as const, text: row.text, from: { botId: bot.id, name: bot.name, color: bot.color } }
        : { kind: "widget" as const, text: row.text, widget: { v: 1 as const, root: row.root } };
      const current = job.messageId ? store.activePath(job.scope.threadId).find(message => message.id === job.messageId) : undefined;
      if (current) return store.patchMessage(job.scope.threadId, current.id, shape)?.id ?? current.id;
      return store.appendMessage(job.scope.threadId, { role: "bot", ...shape }).id;
    }
  });
  return videoGenerations;
}

export function buildVoiceModeDeps({
  IDENTITY, publishVoiceNotice, voiceSpeakerOf, actorPrincipalId, store, authzViewerFromId, canOnBot, botFacts,
  botThreadReadable, conversationOrStart, viewerThreadOf, effectiveBotOwner, botVoiceChat, cfg, providerAccounts,
  serverEngineAllowedFor, VOICE_SERVER_ENGINE, credentialPolicyFor, auditCredentialDecisionFor,
  grokAccountTokenOf, orgGrokAccountAccess, principals, providerAccountOwner, perspicaxKeysUrl, orgAdminCaller,
  grokVoice, reportBackgroundError, openAiVoiceMode, elevenLabsVoiceMode, fishVoiceMode, installedVoices, tts,
  voiceProviderKeys, mediaSourcesFor, isPrincipalId, userPreferenceStore, VOICE_MODE_STORAGE_KEY, desktopViewer,
  toUtterances, VOICE_KEYTERM_RECENT_MESSAGES, voiceKeyterms, configuredKeyterms, realtimeUrl,
  realtimeBotHangups, realtimeWork, voiceCalls, liveSignedIn, directRequestOwners, randomUUID, acceptDirectSend,
  messageSender, usageTriggerFor, speakerFor, respondToCard, REALTIME_WORK_TIMEOUT_MS, userSandbox,
  sandboxPrincipalForTurn, confidentialThreadOwner, orgSpeakerPrincipal, voiceWarmup, startTurn,
  releaseWarmEngine, broadcastVoiceCallEnded, voiceLatency, assertWithinBudget, DATA_DIR, voiceCostUsd,
  noteSpend, appendUsage, withProjectCode,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const voiceModeDeps: VoiceModeDeps = {
    organization: IDENTITY.kind === "perspicax",
    notice: (threadId, message) => publishVoiceNotice(threadId, message),
    speaker: (auth) => {
      if (auth.kind === "loopback" && auth.trust === "service") return null;
      return voiceSpeakerOf(actorPrincipalId(auth));
    },
    target: (auth, botId, threadId) => {
      const bot = store.bot(botId);
      if (!bot) return { status: 404, error: "no such bot" };
      if (IDENTITY.kind === "perspicax") {
        const viewerId = actorPrincipalId(auth);
        const viewer = authzViewerFromId(viewerId);
        if (!viewer || !canOnBot(viewer, "bot.use", botFacts(bot))) return { status: 404, error: "no such bot" };
        if (threadId && (!store.taskByThread(bot.id, threadId) || !botThreadReadable(bot, threadId, viewerId, "thread.post"))) {
          return { status: 404, error: "no such conversation" };
        }
        // a call named no thread: the person's one conversation (the rule the
        // desktop and the phone read), where its turns show up as they happen
        return { botId: bot.id, botName: bot.name, threadId: threadId ?? conversationOrStart(bot, viewerId) ?? viewerThreadOf(bot, viewerId) ?? bot.threadId, ownerPrincipalId: effectiveBotOwner(bot), ...botVoiceChat(bot) };
      }
      return { botId: bot.id, botName: bot.name, threadId: threadId ?? conversationOrStart(bot) ?? bot.threadId, ...botVoiceChat(bot) };
    },
    serverKey: () => IDENTITY.kind === "perspicax" ? cfg.xai?.key : providerAccounts.key(undefined, "xai"),
    hasOwnKey: () => IDENTITY.kind === "perspicax",
    // 2026-10-16 the organization's xAI key gives voice only to the
    // people Perspicax lists it for (an admin always).
    serverKeyAllowed: (speaker) => serverEngineAllowedFor(speaker.principalId, VOICE_SERVER_ENGINE),
    // #5675: org voice means for members only when Perspicax admin allowed
    // (directory voice_allow_org_for_members; default off).
    orgMeansForMembers: () => (IDENTITY.kind === "perspicax" ? liveDeps.perspicaxDirectory?.voiceAllowOrgForMembers() === true : false),
    // #4567: the person's own connected Grok account, before any API key.
    // A disabled person has none. The token is never logged.
    credentialPolicy: (speaker, threadId) => credentialPolicyFor(threadId, speaker.principalId),
    auditCredential: (decision, speaker, threadId) => auditCredentialDecisionFor(threadId, undefined, decision, speaker),
    grokAccount: grokAccountTokenOf,
    // #5200: the organization's Grok account, after everything of the
    // person's and before the organization's key.
    orgAccount: async () => {
      if (IDENTITY.kind !== "perspicax") return undefined;
      const access = await orgGrokAccountAccess();
      return access.ok ? access.accessToken : undefined;
    },
    resolveOwnKey: (sub) => {
      const person = IDENTITY.kind === "perspicax" ? principals.bySubject(IDENTITY.issuer, sub) : null;
      const owner = providerAccountOwner(person?.id);
      return owner ? providerAccounts.resolve(owner, "xai") : Promise.resolve({ ok: false as const, error: "no_key" as const });
    },
    keysUrl: () => perspicaxKeysUrl(),
    isAdmin: (auth) => orgAdminCaller(auth),
    xai: {
      listVoices: grokVoice.listVoices,
      synthesize: grokVoice.synthesize,
      transcribe: grokVoice.transcribe,
      synthesizeStream: grokVoice.synthesizeStream,
      openTranscription: (key, options, handlers) => grokVoice.openTranscriptionStream(key, options, handlers),
      openSpeech: (key, options, handlers) => grokVoice.openSpeechStream(key, options, handlers),
      warm: (key) => void grokVoice.listVoices(key).catch(reportBackgroundError)
    },
    // OpenAI and ElevenLabs (2026-10-29): the person picks who speaks and who
    // hears in Settings > Voice and Edit bot > Voice; each falls back on the
    // others (server/voice/voice-mode.ts)
    openai: openAiVoiceMode,
    elevenlabs: elevenLabsVoiceMode,
    fish: fishVoiceMode,
    ...installedVoices,
    legacyChoice: () => ({ provider: tts.voiceProvider(cfg), voice: cfg.tts?.voice }),
    providerKeys: (provider, speaker) => voiceProviderKeys(provider, speaker),
    mediaSourcesFor,
    preference: (speaker) => {
      if (IDENTITY.kind !== "perspicax" || !speaker.principalId || !isPrincipalId(speaker.principalId)) return undefined;
      const raw = userPreferenceStore.get(speaker.principalId).preferences[VOICE_MODE_STORAGE_KEY];
      if (typeof raw !== "string") return undefined;
      try { return JSON.parse(raw) as unknown; } catch { return undefined; }
    },
    upgrade: (req) => desktopViewer.upgradeOf(req),
    utterances: toUtterances,
    keyterms: (target, speaker) => {
      const person = speaker.principalId && isPrincipalId(speaker.principalId) ? principals.byId(speaker.principalId) : null;
      const viewer = IDENTITY.kind === "perspicax" ? authzViewerFromId(speaker.principalId) : null;
      const otherBotNames = store.bots
        .filter((bot) => bot.id !== target.botId && (IDENTITY.kind !== "perspicax" || (viewer && canOnBot(viewer, "bot.use", botFacts(bot)))))
        .map((bot) => bot.name);
      // target() already checked this person may read the thread
      const recentTexts = store.messagesTail(target.threadId, VOICE_KEYTERM_RECENT_MESSAGES).messages
        .filter((message) => message.kind === "text" && typeof message.text === "string")
        .map((message) => message.text as string);
      return voiceKeyterms({
        botName: target.botName,
        ...(person?.name ? { personName: person.name } : {}),
        otherBotNames,
        configured: configuredKeyterms(process.env.SAGAX_VOICE_KEYTERMS),
        recentTexts
      });
    },
    // Realtime audio is heard and spoken by the voice service. The bot answers
    // through the conversation engine.
    realtime: {
      openUpstream: (key) => grokVoice.openRealtimeSocket(key, realtimeUrl()),
      session: (target, auth, callId) => {
        const threadId = target.threadId;
        return {
          onBotEnd: (end) => {
            realtimeBotHangups.set(callId, end);
            return () => realtimeBotHangups.delete(callId);
          },
          work: realtimeWork({
            onChange: (listener) => store.onChange(listener),
            threadId,
            language: () => voiceCalls.active(threadId)?.language,
            send: async (text) => {
              if (!liveSignedIn(auth)) throw new Error("signed out");
              if ("error" in voiceModeDeps.target(auth, target.botId, threadId)) throw new Error("conversation unavailable");
              const activeRequest = directRequestOwners.get(threadId)?.messageId;
              const language = voiceCalls.active(threadId)?.language;
              const sendId = randomUUID().replaceAll("-", "");
              const receipt = await acceptDirectSend({
                botId: target.botId, threadId, text, sendId,
                sender: messageSender(auth),
                trigger: usageTriggerFor(auth),
                speaker: speakerFor(auth),
                via: "call",
                voiceCall: voiceCalls.markFor(threadId, { callId, ...(language ? { language } : {}) }),
                callId,
                personPresent: true, provenance: "person", typed: true
              });
              return "queued" in receipt
                ? { queued: true as const, sendId }
                : { messageId: "steered" in receipt && activeRequest ? activeRequest : receipt.message.id };
            },
            answer: async (requestId, text) => (await respondToCard({ auth, threadId, requestId, behavior: "answer", message: text, callId })).ok,
            busy: () => Boolean(store.taskByThread(target.botId, threadId)?.busy),
            timeoutMs: REALTIME_WORK_TIMEOUT_MS
          }),
          respond: async (requestId, behavior) => await respondToCard({ auth, threadId, requestId, behavior, callId })
        };
      }
    },
    callSession: {
      confirm: (target, callId, utteranceId) => voiceCalls.confirmUtterance(target.threadId, callId, utteranceId),
      start: (target, callId, language, auth, heartbeat) => {
        voiceCalls.start(target.threadId, callId, language, heartbeat === true);
        if (!auth) return;
        const bot = store.bot(target.botId);
        if (!bot) return;
        // Every start and heartbeat (about every 5 minutes, under sandboxd's
        // 10 minute idle stop) counts as use of the server environment this
        // call's turns work in (the one startTurn picks), so a call never
        // loses it between two questions. Starts nothing.
        if (userSandbox) {
          const person = sandboxPrincipalForTurn({
            botOwnerPrincipalId: effectiveBotOwner(bot), confidentialOwnerPrincipalId: confidentialThreadOwner(target.threadId), routine: false, speakerPrincipalId: orgSpeakerPrincipal(bot, speakerFor(auth))
          })?.trim().toLowerCase();
          if (person) void userSandbox.markUsed(person, bot.id).catch(reportBackgroundError);
        }
        voiceWarmup.begin(target.threadId, callId, (signal) => new Promise<void>((resolve) => {
          void startTurn(bot.id, "", {
            threadId: target.threadId, warmOnly: true,
            callBrainFallback: !realtimeBotHangups.has(callId),
            warmSignal: signal,
            speaker: speakerFor(auth),
            voiceCall: { callId, ...(language && language !== "auto" ? { language } : {}) },
            onWarmSettled: () => resolve()
          }).catch((error) => {
            console.error(`[voice-call] warm skipped: ${error instanceof Error ? error.name : "error"}`);
            resolve();
          });
        }));
      },
      end: (target, callId, auth) => {
        // Drop the call first so a warm that is still retiring does not keep
        // its Perspicax tokens. Then close the idle process. Other devices
        // of this person hang up from the frame.
        if (!voiceCalls.end(target.threadId, callId)) return;
        voiceWarmup.cancel(target.threadId, callId);
        releaseWarmEngine(target.threadId);
        void liveDeps.perspicaxMcp?.endWarm(target.threadId);
        broadcastVoiceCallEnded(target.threadId, callId, "person", auth);
      },
      heard: (target, callId, audio) => {
        if (voiceCalls.active(target.threadId)?.callId !== callId) return;
        voiceLatency.heard(target.threadId, audio);
      }
    },
    assertWithinBudget: () => assertWithinBudget(cfg, DATA_DIR),
    recordUsage: (usage) => {
      const bot = store.bot(usage.target.botId);
      const row: UsageRow = {
        at: new Date().toISOString(),
        botId: usage.target.botId,
        botName: usage.target.botName,
        threadId: usage.target.threadId,
        instanceId: `${usage.provider ?? "xai"}Voice`,
        driverKind: `${usage.provider ?? "xai"}-voice`,
        model: usage.model,
        input: usage.input,
        output: 0,
        // xAI reports no price here: an estimate, so voice counts toward the spend limits
        costUsd: voiceCostUsd(usage.model, usage.input),
        costSource: usage.provider === "computer" ? "reported" : "estimated",
        trigger: usage.speaker.principalId && IDENTITY.kind === "perspicax" ? { kind: "user", principalId: usage.speaker.principalId } : { kind: "owner" },
        ...(IDENTITY.kind === "perspicax" ? { access: usage.via, ...(bot ? { ownerPrincipalId: effectiveBotOwner(bot) } : {}) } : {}),
        ...(usage.payerPrincipalId ? { payerPrincipalId: usage.payerPrincipalId } : {}),
        ...(usage.purpose ? { purpose: usage.purpose } : {}),
      };
      noteSpend(DATA_DIR, row, appendUsage(DATA_DIR, withProjectCode(store, row)));
    }
  };
  return voiceModeDeps;
}

export function buildConnectorRegistry({
  ConnectorRegistry, DATA_DIR, IDENTITY, separateAccountInstance, DEFAULT_ACCOUNT, claudeAiProvider,
  signedInFolders, localPrincipalId, claudeAccountForPrincipal, folderInstance, claudeAiInventory,
  driverDisplayName, grokComProvider, isPrincipalId, principalLoginDir, grokAccountKindFor, relayAccountLabel,
  engineLogins, testConnectorHost, chatgptAppsProvider, codexConnectorSignIns, codexConnectorLaunch,
  codexConnectorHost,
}: Record<string, any>) {
  const connectorRegistry = new ConnectorRegistry({
    dataDir: DATA_DIR,
    accountInstance: (_provider, instanceId) => (IDENTITY.kind !== "perspicax" || separateAccountInstance(instanceId) ? instanceId : DEFAULT_ACCOUNT),
    providers: [
      claudeAiProvider({
        instances: (principalId) => {
          if (IDENTITY.kind === "perspicax") return signedInFolders(principalId, "claudeAgent", "primary");
          if (principalId !== localPrincipalId().trim().toLowerCase()) return [];
          const account = claudeAccountForPrincipal(principalId);
          return "unavailable" in account || !account.instanceId ? [] : [account.instanceId];
        },
        account: (principalId, accountId) => {
          const instanceId = IDENTITY.kind === "perspicax" ? folderInstance("claudeAgent", accountId) : accountId;
          return instanceId ? claudeAccountForPrincipal(principalId, instanceId) : { unavailable: "no_engine" };
        },
        inventory: claudeAiInventory,
        label: () => driverDisplayName("claudeAgent"),
      }),
      grokComProvider({
        // Grok sign-ins of a person exist on an organization server only
        signIns: (principalId) => IDENTITY.kind !== "perspicax" || !isPrincipalId(principalId)
          ? []
          : (["primary", "second"] as const).flatMap((slot) => signedInFolders(principalId, "grokAgent", slot).map((instanceId) => ({ instanceId, slot }))),
        home: (principalId, accountId, slot) => principalLoginDir(principalId, "grokAgent", slot, accountId === DEFAULT_ACCOUNT ? undefined : accountId),
        kind: (principalId, accountId, slot) => grokAccountKindFor(principalId, slot, accountId === DEFAULT_ACCOUNT ? undefined : accountId),
        label: (_accountId, slot, kind) => (slot === "second" ? relayAccountLabel(driverDisplayName("grokAgent"), kind) : driverDisplayName("grokAgent")),
        probe: async (principalId, accountId, slot, force) => {
          const instanceId = folderInstance("grokAgent", accountId);
          if (instanceId) await engineLogins?.readReach(principalId, instanceId, slot, force);
        },
      }),
      // #3348: the test connector host stands for this provider in tests only
      testConnectorHost?.source ?? chatgptAppsProvider({
        signIns: codexConnectorSignIns,
        list: async (principalId, accountId) => {
          const launch = codexConnectorLaunch(principalId, accountId);
          return launch ? codexConnectorHost.listApps(launch) : undefined;
        },
      }),
    ],
  });
  return connectorRegistry;
}

export function buildConnectorHub({
  createConnectorHub, testConnectorHost, createGrokConnectorHost, folderInstance, engineLogins,
  connectorHostMemoryOk, createClaudeConnectorHost, IDENTITY, localPrincipalId, claudeAccountForPrincipal,
  codexConnectorHost,
}: Record<string, any>) {
  /** #3348 (L5): the hosts that run call_connector, one per provider. The
   * Grok host (#3350, L7), the Claude host (#3352, L9) and the Codex host
   * (#3353, L10) each run one approved call on the person's own sign-in of
   * that provider. */
  const connectorHub = createConnectorHub([
    ...(testConnectorHost ? [testConnectorHost.host] : []),
    createGrokConnectorHost({
      launch: (principalId, account) => {
        const instanceId = folderInstance("grokAgent", account.instanceId);
        return (instanceId ? engineLogins?.grokConnectorLaunch(principalId, instanceId, account.slot) : null) ?? undefined;
      },
      pool: { memoryOk: connectorHostMemoryOk },
    }),
    createClaudeConnectorHost({
      // the same sign-in the registry read the person's claude.ai connectors from
      launch: (principalId, account) => {
        if (IDENTITY.kind !== "perspicax" && principalId !== localPrincipalId().trim().toLowerCase()) return undefined;
        const instanceId = IDENTITY.kind === "perspicax" ? folderInstance("claudeAgent", account.instanceId) : account.instanceId;
        if (!instanceId) return undefined;
        const signedIn = claudeAccountForPrincipal(principalId, instanceId);
        return "unavailable" in signedIn ? undefined : { cli: signedIn.cli, env: signedIn.env };
      },
    }),
    codexConnectorHost,
  ]);
  return connectorHub;
}
