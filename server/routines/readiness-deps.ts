// @ts-nocheck
/** routineReadinessDeps, the RoutineManager wiring and the routines zone's
 * Lot E/F / waits / heartbeat wiring. Pure move from server/index.ts (one
 * block, one factory, host through getHost like the leaves). */
import { createHash } from "node:crypto"; import { personGone } from "../people/person-gone.ts";
import { FLOW_WATCH_CHECK } from "../proactive/flow-watches.ts";
import { accountCardCoversRoutineAlert } from "../engines/refused-account-fallback.ts";
import { engineFallbackKey } from "../engines/engine-fallback-card.ts";
import { raiseClaimedAsks } from "./claimed-card-raise.ts";
import { ownedTriggerOf } from "../../shared/routine-github.ts";
import { onMemoryChange, settleOpenTurnFile } from "../memory/memory-journal.ts";
import { refusalReason, refusalTarget } from "../tools/tool-refusals.ts";
import { signalKeys } from "../proactive/signal-ledger.ts";
import { turnPersonFor } from "../turns/turn-reach.ts";
import { reviewCheckKind } from "../proactive/review-routines.ts";
import { isRoom } from "../rooms/room-ask-cards.ts";
import { soloRoutineTriggers } from "./routine-readiness.ts";
import { createRoutineReadinessComputers } from "./routine-readiness-computers.ts";
import { createRoutineScheduleCards } from "../index-leaves/routineScheduleCards.ts";
import { RoutineManager } from "./routines.ts";
import { continuedConversation } from "./routine-same-conversation.ts";
import { LocalAwayTracker } from "./routine-away.ts";
import { resolvedWatchSource, RoutineWatchStates } from "./routine-watch.ts";
import { parseRoutinePrecheck } from "./routine-precheck.ts";
import { ProactiveMetricsLedger, usefulnessSources } from "../proactive/proactive-metrics.ts";
import { ProactiveEngine } from "../proactive/proactive.ts";
import { ProactiveProposals, ProactiveWaker, PROACTIVE_WAKE_BUDGET, ProactivePendingFile, proactiveWakeEndedOtherwise } from "../proactive/proactive-wake.ts";
import { BotEventSubscriptions } from "../bot-events/bot-event-subscriptions.ts";
import { createHeavyExpertFence } from "../heavy-team.ts";
import { HeartbeatManager, HEARTBEAT_CHECK, HEARTBEAT_PATH, isHeartbeatRoutine } from "../heartbeat/heartbeat.ts";
import { createToolRefusalGuard } from "../host/tool-refusal-guard.ts";
import { checkMediaDestination } from "../media/media-proxy-guard.ts";
import { listedRoutine } from "./routine-lookup.ts";
import { routineLine, startRoutineTurn } from "./routine-turn-options.ts";
import { wireTurnBudget } from "../host/turn-budget-wiring.ts";
import { roomIncidentAudience } from "../index-leaves/roomIncidentAudience.ts";

/** #4250: a short stable tag of a notice's words, so the same words for the
 * same run are told once and new words are told. */
function signalWordsTag(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export type Host = Record<string, any>;

export function createRoutineReadinessArea(getHost: () => Host): any {
  const host = getHost;
  // Load queued handoffs before scheduler recovery can fail an interrupted
  // run. Its failure callback can then durably drop that work immediately;
  // nothing dispatches until the listener is ready below.
  const commsBus: CommsBus = {
    store: host().store,
    broadcast: host().broadcast,
    threadSlotFree: (botId) => !host().botAtThreadCapacity(botId),
    canAdmitDirectTurn: host().canAdmitDirectTurn
  };
  host().loadDelegationReceipts(host().delegationWatch);

  // Settings > Bot (server/bots/bot-settings.ts): the zone routines read wall
  // clocks in, the server's by default and, on an organization server, each
  // routine's person's own when they chose one.
  // An organization server with no zone chosen (person or server) used the
  // host's UTC, so "every day at 12:00" ran at 08:00 Eastern: it defaults to
  // SAGAX_DEFAULT_TIME_ZONE, else America/Toronto on a UTC host.
  host().setRoutineTimeZone(() => host().botSettings.server().timeZone
    ?? (host().IDENTITY.kind === "perspicax" ? host().defaultOrgTimeZone(host().hostTimeZone(), process.env.SAGAX_DEFAULT_TIME_ZONE) ?? undefined : undefined));
  /** A solo server's person, from their pages' beats (server/routines/routine-away.ts). */
  const localRoutineAway = new LocalAwayTracker();
  /** Whether the person a routine runs as is there now. Presence on an
   * organization server (declared further down; read only once routines tick). */
  function routineAwayVerdict(principalId: string | undefined): AwayVerdict {
    if (host().IDENTITY.kind === "perspicax") return principalId ? host().verdictFromPresence(host().presence.view(principalId).state) : "unknown";
    return localRoutineAway.verdict(Date.now());
  }
  /** Routines that run when something changes (2026-10-26, server/routines/routine-watch.ts):
   * where a routine's watch reads, and how it calls its read tool. */
  const routineWatchStates = new RoutineWatchStates(host().join(host().DATA_DIR, "routine-watch"));
  /** Where the bot of a routine works, reached without waking anything:
   * organization server, the place a run of it gets (decideWorkplace and the
   * plugin hooks' rule: the person's server environment or their computer,
   * never this server); solo server, its cloud computer, its Local VM, or its
   * own folder on this machine. */
  /** A read tool for a watch: one of the bot's remote MCP servers (its own
   * sign-in, the tool not switched off), else a Perspicax tool in the name of
   * the person the routine runs as, through their routine delegation. The
   * read-only rule itself is server/routines/routine-watch-tools.ts. */
  const routineWatchDeps: RoutineWatchDeps = {
    place: host().routineWatchPlace,
    keepSource: (routine, before, after) => host().routines?.keepWatchSource(routine, before, after),
    listTools: host().routineWatchCallTool.list,
    callTool: host().routineWatchCallTool,
    states: routineWatchStates,
    now: () => Date.now()
  };
  async function normalizeWatchForSave(routine: WatchRoutine, watch: import("../shared/routine-watch.ts").RoutineWatchPrecheck) {
    return { ...watch, source: await resolvedWatchSource(routineWatchDeps, routine, watch, AbortSignal.timeout(15_000)) };
  }
  async function normalizeRoutineBody(body: any, routine: WatchRoutine) {
    if (body?.precheck?.source?.type !== "tool") return body;
    const watch = parseRoutinePrecheck(body.precheck);
    return watch.kind === "watch" ? { ...body, precheck: await normalizeWatchForSave(routine, watch) } : body;
  }
  const routineWatchEvaluator = host().createRoutineWatchEvaluator(routineWatchDeps);
  // Recovery can synchronously offer failed-run events from the constructor.
  // Keep the waker ready so those events join its usual batch.
  const proactiveProposals = new ProactiveProposals(process.env.VITEST ? null : host().join(host().DATA_DIR, "proactive-proposals.json"));
  /** #2698: per-bot proactivity metrics (wakes, proposals, writes, cost). */
  const proactiveMetrics = new ProactiveMetricsLedger({
    file: process.env.VITEST ? null : host().join(host().DATA_DIR, "proactive-metrics.json"),
    timeZone: () => host().routineTimeZone(),
    // #4250 (S9): usefulness, read from the signal ledger, the runs and the usage ledger
    usefulness: usefulnessSources({
      signals: (botId) => host().signalLedger.entries({ bot: botId }).map(({ entry }) => entry),
      runs: (botId) => host().routines?.listRunsForBot(botId) ?? [],
      routineName: (routineId) => host().routines?.routineById(routineId)?.name,
      turns: (botId, range) => host().readUsage(host().DATA_DIR, range).flatMap((row) => row.botId === botId && row.trigger.kind === "routine" && row.trigger.routineId
        ? [{ at: row.at, input: row.input, output: row.output, routineId: row.trigger.routineId }] : []),
    }),
  });
  proactiveProposals.observe((event) => proactiveMetrics.count(event.botId, event.kind));
  if (!process.env.VITEST) process.once("exit", () => proactiveMetrics.flush());
  /** #2700: outbound event subscriptions (URL or routine) of each bot. On the
   * shared server a URL must resolve to public addresses only. */
  const botEventDestinationCheck = async (url: URL): Promise<void> => {
    if (host().IDENTITY.kind === "perspicax") await checkMediaDestination(url);
  };
  const subscriptionRoutine = (id: string) => {
    const routine = listedRoutine(host().routines, id);
    return routine ? { id: routine.id, botId: routine.botId, name: routine.name, prompt: routine.prompt, runOn: routine.runOn } : undefined;
  };
  const botEventSubscriptions = new BotEventSubscriptions({
    file: process.env.VITEST ? null : host().join(host().DATA_DIR, "bot-event-subscriptions.json"),
    checkDestination: botEventDestinationCheck,
    routine: subscriptionRoutine,
    enqueue: (input) => {
      if (!host().routines) throw new Error("routines are not ready");
      return host().routines.enqueueWebhook(input);
    },
    botName: (botId) => host().store.bot(botId)?.name || "Bot"
  });
  /** Control layer for each wake step: classify, dry-run writes, defer to
   * ordinary approval. Wired from tool starts on an active wake. */
  const proactiveEngine = new ProactiveEngine({
    bot: (botId) => host().store.bot(botId) ?? undefined,
    coveredByRules: (botId, action) => {
      const bot = host().store.bot(botId);
      if (!bot || !action.tool) return false;
      return Boolean(bot.alwaysAllow?.includes(action.tool));
    },
    approvalLevel: (botId) => {
      const bot = host().store.bot(botId);
      return bot ? host().approvalModeFor(bot) : undefined;
    }
  });
  /** 2026-11-02: gathered events survive a restart (ids only). */
  const proactivePending = new ProactivePendingFile(host().join(host().DATA_DIR, "proactive-pending.json"));
  const proactiveWaker = new ProactiveWaker({
    // #4250: event keys in the person's signal ledger (a restart wakes once)
    signals: host().signalLedger,
    pendingChanged: (botId, events) => proactivePending.set(botId, events),
    // #4528: a wake's end settles the rows a previous process left for its run
    settled: (botId, runId) => proactivePending.settled(botId, runId),
    // 2026-11-03 (audit S-2): events gather per (bot, person); an event
    // without runAs is the owner's
    owner: (botId) => {
      const bot = host().store.bot(botId);
      return bot ? host().effectiveBotOwner(bot) || undefined : undefined;
    },
    bot: (botId) => {
      const bot = host().store.bot(botId);
      // a hidden or temporary bot has no conversation to act in
      return bot && !bot.hidden && !bot.temporary ? bot : undefined;
    },
    log: (botId, line) => host().proactiveEventsLine(botId, line),
    // #4528: the run itself, so its id settles this wake's events alone
    wake: (batch) => host().startProactiveWake(batch, false, batch.runAs) || false,
    // 2026-11-02: a teammate's notice no wake will run for is still shown
    dropped: (botId, events) => {
      for (const event of events) {
        if (event.peer) host().surfacePeerNotice(botId, event.peer);
      }
    },
    // Cheap expired marker: do not start another wake that would fail the same way.
    engineExpired: (botId) => {
      if (!host().engineLogins) return false;
      const bot = host().store.bot(botId);
      if (!bot || !host().namesEngine(bot.modelSelection)) return false;
      const driver = host().registry.cliTarget(bot.modelSelection.instanceId)?.driverKind;
      if (!driver || !host().isLoginDriver(driver)) return false;
      const payer = host().effectiveBotOwner(bot)?.trim();
      return Boolean(payer && host().engineLogins.expired(payer, driver, "primary", bot.modelSelection.instanceId));
    },
    // the verification fixtures shorten the gathering window, and the time
    // between one bot's wakes (a streak of wakes in seconds)
    ...(Number(process.env.SAGAX_PROACTIVE_GATHER_MS) > 0 ? { gatherMs: Number(process.env.SAGAX_PROACTIVE_GATHER_MS) } : {}),
    ...(Number(process.env.SAGAX_PROACTIVE_MIN_INTERVAL_MS) > 0 ? { budget: { ...PROACTIVE_WAKE_BUDGET, minIntervalMs: Number(process.env.SAGAX_PROACTIVE_MIN_INTERVAL_MS) } } : {})
  });

  // One-to-one chat this bot owns (not a room). Used by wait follow-ups and waits bootstrap.
  const directChatOf = (botId: string, threadId: string): boolean => {
    const source = host().connectorThread(botId, threadId);
    return source !== null && !source.group;
  };
  /** Resolve the same worker Auto pick and account plan as routine startTurn. */
  function routineReadinessBot(routine: ReadinessRoutine, run: ReadinessRun) {
    const speaker = host().routineRunSpeaker({ botId: run.botId, runAs: run.runAs ?? routine.runAs });
    return host().routineReadinessTarget(run, {
      bot: (id, threadId) => threadId ? host().botForThread(id, threadId) : host().store.bot(id),
      pick: (bot) => host().autoPickForTurn({ bot, threadId: run.threadId ?? "", speaker, role: "worker", text: run.prompt ?? routine.prompt })?.pick.selection,
    });
  }
  function routineReadinessEngine(routine: ReadinessRoutine, run: ReadinessRun) {
    const bot = routineReadinessBot(routine, run);
    return bot ? host().routineEngineForBot(bot, host().routineRunSpeaker({ botId: run.botId, runAs: run.runAs ?? routine.runAs })) : undefined;
  }
  function refusalAccount(via: string, principal?: string, slot = "primary"): string {
    return JSON.stringify([via === "owner-key" || via === "speaker-key" ? "key" : via, principal ?? "organization", slot]);
  }
  /** #3125: right after a start the organization directory (the people's keys,
   * the engines they may use) is not read yet, so every key-backed engine looks
   * signed out. Wait for that first read inside the probe's time; still unread,
   * the engine is reported as starting and the scheduler checks again. */
  const ROUTINE_DIRECTORY_WAIT_MS = 3_500;
  async function routineEngineOnceDirectoryLoaded(routine: ReadinessRoutine, run: ReadinessRun, engine: ReadinessEngine, signal: AbortSignal): Promise<ReadinessEngine | undefined> {
    const directory = host().perspicaxDirectory;
    if (!directory || directory.state().syncedAt !== undefined) return engine;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      directory.refresh("routine-readiness"),
      new Promise<void>(resolve => {
        timer = setTimeout(resolve, ROUTINE_DIRECTORY_WAIT_MS);
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
    ]).finally(() => clearTimeout(timer));
    if (directory.state().syncedAt !== undefined) return routineReadinessEngine(routine, run);
    return { ...engine, starting: true };
  }
  let routineReadinessConfigRevision = 0;
  host().onConfigSaved(() => { routineReadinessConfigRevision += 1; });
  const routineReadinessComputers = createRoutineReadinessComputers(getHost);
  const routineReadinessDeps: RoutineReadinessDeps = {
    cacheKey: (routine, run) => {
      const bot = host().store.bot(run.botId);
      const engine = routineReadinessEngine(routine, run);
      return JSON.stringify([routineReadinessConfigRevision, engine, bot?.modelSelection, bot?.mcpServers, bot?.toolScope, bot?.assignedSkills, bot?.computer, bot?.remoteHosts]);
    },
    engine: async (routine, run, signal) => {
      const engine = routineReadinessEngine(routine, run);
      if (!engine || host().IDENTITY.kind === "perspicax") return engine?.signedIn === false ? routineEngineOnceDirectoryLoaded(routine, run, engine, signal) : engine;
      // A settings write can replace a provider key or compatible endpoint
      // before the installation probe cache refreshes. Probe the current instance.
      const snapshot = await host().registry.get(engine.engine)?.snapshot();
      return snapshot ? { ...engine, signedIn: snapshot.state === "available" && snapshot.authenticated !== false, signedInAt: Date.now() } : engine;
    },
    fallback: (_routine, run, primary, backup, cause) => {
      const bot = host().store.bot(run.botId);
      if (bot) host().raiseEngineFallback(bot, host().botMainThread(bot.id) ?? bot.threadId, primary, backup.name, cause, run.id);
    },
    backup: async (routine, run, primary) => {
      const speaker = host().routineRunSpeaker({ botId: run.botId, runAs: run.runAs ?? routine.runAs });
      const backup = await host().limitFailover.backupFor(run.botId, run.threadId ?? "", speaker, primary.engine);
      const bot = run.threadId ? host().botForThread(run.botId, run.threadId) : host().store.bot(run.botId);
      return backup && bot ? host().routineEngineForBot({ ...bot, modelSelection: backup }, speaker) : undefined;
    },
    skills: (routine, run) => {
      const bot = routineReadinessBot(routine, run);
      if (!bot) return undefined;
      const inventory = host().scopedSkillInventory(bot, host().registry.get(bot.modelSelection.instanceId), run.runAs ?? routine.runAs);
      // Partial discovery cannot prove that an unlisted skill is absent.
      return inventory.incomplete ? undefined : inventory.rows.filter(row => row.enabled && row.kind === "skill").map(row => row.name);
    },
    flowSkills: (_routine, run) => {
      const bot = host().store.bot(run.botId);
      if (!bot) return undefined;
      return host().routineFlowSkills(host().IDENTITY.kind === "perspicax", host().perspicaxDirectory?.flowPlugins(), host().orgFlowPlugins.status());
    },
    mcp: (_routine, run) => {
      const bot = host().store.bot(run.botId);
      if (!bot) return undefined;
      const principal = host().effectiveRunAs(run) ?? host().localPrincipalId();
      const plugins = host().scopedPluginMcp(bot, principal);
      const personal = host().IDENTITY.kind === "perspicax" && principal ? host().personConnections.servers(principal) : {};
      const known = [...Object.keys(host().cfg.mcpServers ?? {}), ...plugins.map(server => server.name), ...Object.keys(personal), ...(host().IDENTITY.kind === "perspicax" ? ["perspicax"] : [])];
      const enabled = [...Object.keys(host().engineMcpServers(bot)), ...plugins.map(server => server.name),
        ...Object.entries(personal).filter(([, server]) => server.enabled).map(([name]) => name),
        ...(host().IDENTITY.kind === "perspicax" ? ["perspicax"] : [])].filter(name => name === "perspicax" || host().canUseMcpServer(bot.toolScope, name));
      return { known, enabled, ...(host().IDENTITY.kind === "perspicax" ? { toolPrefixes: { cw_psa: "perspicax" } } : {}) };
    },
    // #4360: only a server linked to an organization has an organization
    // connection to check; without one, « Check routine » checks the routine's
    // own triggers instead (a relay source never reaches this server).
    ...(host().IDENTITY.kind === "perspicax" ? {
      perspicax: async (_routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal) => {
        if (!host().perspicaxMcp) return undefined;
        const principal = host().effectiveRunAs(run);
        if (!host().store.bot(run.botId) || !principal) return undefined;
        return host().perspicaxMcp.probeReadiness(principal, signal);
      },
    } : {
      triggers: (routine: ReadinessRoutine) => routine.id ? soloRoutineTriggers(host().webhooks.list(), routine.id) : undefined,
    }),
    flow: async (routine, run, signal) => {
      if (!host().perspicaxMcp) throw new Error("Perspicax Flow readiness is unavailable on this server.");
      const bot = host().store.bot(run.botId);
      const principal = host().effectiveRunAs({ ...run, runAs: run.runAs ?? routine.runAs });
      if (!bot || !principal) throw new Error("Perspicax routine person or bot is unavailable.");
      return host().perspicaxMcp.probeFlowReadiness(principal, bot.id, host().routineFlowInput(run.prompt ?? routine.prompt), signal);
    },
    computers: (routine, run, signal) => routineReadinessComputers(routine, run, signal),
  };
  const { routineWallClockZone, routineScheduleForChat } = createRoutineScheduleCards(getHost);
  const routinesArea = new RoutineManager({
    onFolderChanged: (botId, from, to) => host().webhooks.refileFolder(botId, from, to), triggerFoldersOf: (botId) => host().webhooks.foldersInUse(botId),
    postsEachResult: (run) => host().routineEffectivePostResults(run),
    readiness: (routine, run, mode) => host().checkRoutineReadiness(routine, run, routineReadinessDeps, mode),
    prepareTurn: async (run) => {
      // A limit's takeover already chose the model this start runs on
      // (run.limitTakeover, read by startTurn): no second pre-flight move.
      if (!run.threadId || run.limitTakeover) return;
      const bot = routineReadinessBot({ botId: run.botId, prompt: run.prompt ?? "" }, run);
      await host().limitFailover.beforeTurn(run.botId, run.threadId, host().routineRunSpeaker(run), bot?.modelSelection);
    },
    engineForRun: (run) => routineReadinessEngine({ botId: run.botId, prompt: run.prompt ?? "" }, run),
    checkModel: (botId, model) => host().routineModelRefusal(botId, model),
    checkEffort: (botId, effort, model) => {
      const bot = host().store.bot(botId);
      const instance = bot && host().registry.get(bot.modelSelection.instanceId);
      if (!instance || !bot) return null;
      const decided = host().routineTurnEffort({ effort, botInstanceId: instance.instanceId, turnInstanceId: instance.instanceId,
        takenOver: false, levels: instance.adapter.capabilities.effortLevels,
        option: instance.models.options.find(option => option.id === (model ?? bot.modelSelection.model)) });
      return decided && "ignored" in decided ? `Effort "${effort}" is not offered by this bot's engine for this model.` : null;
    },
    botName: (botId) => host().store.bot(botId)?.name,
    evaluateWatch: (routine, watch) => routineWatchEvaluator(routine, watch),
    forgetWatch: (routineId) => routineWatchStates.forget(routineId),
    // #2018: "Commentaires des artefacts" (server/claude-artifacts/comments-routine.ts)
    // #3456: the bot's daily brief (server/proactive/brief-routine.ts)
    // #4250 (S8): the end of day and weekly reviews (server/proactive/review-routines.ts)
    // #4250 (S5): a Pulsatrix Flow watch the person turned on (server/proactive/flow-watches.ts)
    evaluateCode: (routine, precheck) => {
      if (precheck.check === "daily_brief") return host().briefRoutineCheck(routine);
      if (precheck.check === FLOW_WATCH_CHECK) return host().flowWatches.check(routine);
      // #4250 (S5): the bot's HEARTBEAT.md checklist (server/heartbeat/heartbeat.ts)
      if (precheck.check === HEARTBEAT_CHECK) return heartbeat.check(routine);
      const review = reviewCheckKind(precheck.check);
      return review ? host().reviewRoutineCheck(routine, review) : host().claudeArtifactCommentsCheck(routine);
    },
    startsConfined: (routine) => isHeartbeatRoutine(routine) && heartbeat.holdsConfined(routine.botId),
    languageFor: (routine) => {
      const person = host().IDENTITY.kind === "perspicax" && routine.botId
        ? host().effectiveRunAs({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) })
        : undefined;
      return host().languageOfPerson(person && host().isPrincipalId(person) ? person : undefined);
    },
    timeZoneFor: routineWallClockZone,
    emit: (payload) => {
      // 2026-11-04: a dispatch pass refreshes its KPI dashboard, no model turn
      if (payload.kind === "routine.run" && payload.run && typeof payload.run === "object") host().refreshDispatchKpiAfterRun(payload.run as RoutineRun);
      if (payload.kind === "routine" && payload.routine && typeof payload.routine === "object") {
        const wire = host().routineOnWire(payload.routine as Routine);
        host().routineNeedsWatch.noteSent(wire.id, wire.needsPerson);
        host().broadcast({ ...payload, routine: wire });
      } else host().broadcast(payload);
      // #4098: a run that moved may move what its routine needs of the person
      if (payload.kind === "routine.run" || payload.kind === "routine.deleted") host().routineNeedsWatch.touch();
    },
    ...(host().IDENTITY.kind === "perspicax" ? {
      admit: host().routineAdmission,
      memoryHint: host().routineMemoryHint,
      onSuspended: host().routineSuspended,
      onResumed: (routine: Routine) => host().routineAudit("routine.resumed", host().effectiveRunAs(routine), { routine })
    } : {}),
    // #4250 (S7): the person's last answers to the routine's keyed cards
    answersNote: (run) => host().routineAnswersNote(run),
    teammatesContinue: (threadId) => host().coordinator.awaitsTeammates(threadId),
    // 2026-11-01: a run ends as its teammates' work did (server/routines/routines.ts settleCompleted).
    handedOutOutcome: (threadId, since) => {
      const outcome = host().coordinator.handedOutOutcome(threadId, since);
      return outcome && {
        ...outcome,
        failed: outcome.failed.map(({ botId, ...rest }) => ({ name: host().store.bot(botId)?.name ?? "A teammate", ...rest })),
        ...(outcome.handed ? { handed: outcome.handed.map((entry) => ({ ...entry, ...(host().store.bot(entry.botId)?.name ? { name: host().store.bot(entry.botId)!.name } : {}) })) } : {}),
      };
    },
    // 2026-11-01: a running run whose turn is gone ends as lost (server/routines/routines.ts endLostTurns).
    // Read lazily at tick time; a value declared later in this module still
    // initializing counts as alive, never as lost.
    turnAlive: (botId, threadId) => {
      try {
        return host().threadBusy(botId, threadId) || host().pendingComputerResumes.has(threadId) || host().coordinator.awaitsTeammates(threadId) || host().coordinator.activeDirect(threadId);
      } catch {
        return true;
      }
    },
    // 2026-11-03: a question card that outlives the turn holds the run (routines.ts turn.completed)
    // #4528: a permission card too, so the run waiting on it outlives a restart
    awaitsPerson: (threadId) => host().awaitsPersonOnCard(threadId),
    cardRaisedSince: (threadId, since) => (host().askReplacedAt.get(threadId) ?? -Infinity) >= since
      || host().store.messagesFor(threadId).some((message) => message.kind === "options" && message.at >= since && Boolean(message.card)),
    // 2026-11-08 (QA 0.8.66 F4): the card the bot announced is drawn for real
    // #4205: a cancelled or superseded run's question cards are closed
    closeRunCards: (threadId, since, roomCards) => {
      host().retireThreadQuestions(threadId, { since });
      // #4219: the cards the run drew in its source room, those exactly
      for (const card of roomCards ?? []) host().retireThreadQuestions(card.threadId, { messageId: card.messageId });
    },
    raiseClaimedCard: (threadId, claim, card) => {
      // #4205: one card per separate ask, each with its own choices (the pinned card pages them)
      // #4233: a repeating routine's run raises them holding nothing, each
      // keyed by its text: the same ask in the next run replaces its pending
      // card in place (#4205 keys), never a second card nor a second ring
      // #5025: an ask an open card of the bot for the person already
      // carries (same ask, same ticket, this trigger's earlier run) draws nothing
      const owning = host().store.botByThread(threadId);
      const keys = owning && card?.noHold ? host().askKeysFor(owning, threadId, threadId) : null;
      return raiseClaimedAsks(threadId, host().redactSecretsInText(claim), card, {
        open: () => (owning ? host().openCardsForClaim(owning, threadId, card?.earlierThreads ?? []) : []),
        keys: keys && {
          find: (key) => keys.find(key, () => true),
          remember: keys.remember,
          patch: (cardThreadId, messageId, next) => Boolean(host().store.patchMessage(cardThreadId, messageId, { card: next })),
        },
        raise: (choice) => host().raiseHarnessQuestion(threadId, choice, "output"),
      });
    },
    hasPendingDelegations: (threadId) => host().coordinator.awaitsTeammates(threadId) ||
      [...host().delegationWatch.values()].some((watch) => watch.sourceThreadId === threadId) ||
      host().pendingDelegationWakes.has(threadId),
    handedOffWorkLive: (threadId) => host().coordinator.outstandingDirect(threadId).length > 0 ||
      [...host().delegationWatch.values()].some((watch) => watch.sourceThreadId === threadId) || host().pendingDelegationWakes.has(threadId),
    botState: host().unattendedDispatchState, botPresent: (botId) => Boolean(host().store.bot(botId)),
    // A bot run's failed turn, read by the usage-limit failover before the run
    // fails (server/limit-failover-host.ts routineLimit): which engine really
    // refused, and who takes the run over now.
    usageLimit: (run, failure, facts, takeover) => run.threadId
      ? host().limitFailover.routineLimit({ threadId: run.threadId, cause: failure, stopReason: facts.stopReason, takeover })
      : null,
    onTriggerRoutineRemoved: (routine) => { host().webhooks.removeOwnedRoutine(routine.id); },
    onTriggerRoutineUpdated: (routine) => {
      // 2026-10-29: switching to "When a webhook arrives" binds the webhook here, idempotently.
      host().bindOwnedTrigger(routine);
      host().webhooks.syncOwned({
        id: routine.id,
        name: routine.name,
        prompt: routine.prompt,
        botId: routine.botId,
        runOn: routine.runOn,
        enabled: routine.enabled,
        ...(ownedTriggerOf(routine.schedule).github ? { github: ownedTriggerOf(routine.schedule).github } : {}),
        ...(ownedTriggerOf(routine.schedule).perspicax ? { perspicax: ownedTriggerOf(routine.schedule).perspicax } : {})
      });
    },
    goalState: (groupId, coordinatorBotId) => {
      const group = host().store.group(groupId);
      const coordinator = host().store.bot(coordinatorBotId);
      if (
        !group ||
        group.dm ||
        !coordinator ||
        coordinator.hidden ||
        !group.memberIds.includes(coordinator.id)
      ) {
        return "missing";
      }
      return host().groupIsWorking(group) || host().coordinator.busy ? "busy" : "ready";
    },
    createTask: (botId, title, activate = false, run) => {
      // Private threads: the run's thread is the person it runs as (else the bot owner's).
      // Tagged from its first instant (2026-10-28), in the very frame that
      // announces it (2026-11-03): an execution task untagged even for one
      // frame is the newest plain thread, which the one-conversation rule
      // (shared/single-stream.ts) takes for the person's conversation, and the
      // chat on screen followed it and came back. syncRoutineRunToSource keeps
      // the tag; a person writing in it later still promotes it.
      // #4711: on the model the person's conversation shows (its chip), never an older one.
      const task = host().store.createTask(botId, title, activate, undefined, undefined, undefined, host().privateThreads() && run?.runAs ? run.runAs : undefined,
        host().runTaskModelFor(botId, run), false, undefined, false, undefined, run && !activate ? run.id : undefined);
      // On a Cloud home a run's conversation is opened, like its results
      // conversation, by whoever wrote the routine: a run of one that is
      // nobody's is confined to a folder of its own, never the bot's project.
      // A webhook's run is the owner's: only their own devices can create,
      // edit or rotate a webhook, so it works at the bot's own level, in its
      // folder, as on the desktop. Its payload still never reaches the lent
      // Mac: cloud-lending.ts refuses every webhook run by its trigger.
      // The store's frame announces it. A run's task that stays in the
      // background leaves the open thread alone, so that frame carries no
      // transcript: a whole thread on every scheduled run once passed the phone
      // sidecar's 4 MiB event ceiling and ended the stream (an earlier note).
      return task;
    },
    // Pre-warm (server/threads/thread-prewarm.ts): a scheduled bot run's engine starts
    // PREWARM_ENGINE_LEAD_MS ahead in the task its run will take, with the
    // run's own speaker and place, so the run is not a cold start.
    reserveTask: (botId, title, run) => {
      // hidden like a run's task until the run takes it (then tagged with its
      // run), from the frame that announces it (createTask above)
      const task = host().store.createTask(botId, title, false, undefined, undefined, undefined, host().privateThreads() && run.runAs ? run.runAs : undefined,
        host().runTaskModelFor(botId, run), false, undefined, false, undefined, `${host().RESERVED_RUN_PREFIX}${run.routineId}`);
      if (!task) return null;
      return task;
    },
    claimReservedTask: (botId, threadId, runId) => {
      // tagged with its run at once, so it never shows as a conversation
      if (host().store.taskByThread(botId, threadId)?.routineRunId?.startsWith(host().RESERVED_RUN_PREFIX)) host().store.patchTask(botId, threadId, { routineRunId: runId });
    },
    releaseReservedTask: (botId, threadId) => {
      host().threadPrewarm.cancel(threadId);
      const task = host().store.taskByThread(botId, threadId);
      if (!task || !task.routineRunId?.startsWith(host().RESERVED_RUN_PREFIX) || host().store.messagesFor(threadId).length > 0 || host().threadBusy(botId, threadId)) return;
      host().store.deleteTask(botId, threadId);
    },
    prewarmEngine: (routine, _dueAt, threadId) => {
      if (routine.target !== "bot") return;
      const outcome = host().prewarmThread(routine.botId, threadId, `routine:${routine.id}`, {
        speaker: host().routineRunSpeaker({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) }),
        runOn: routine.runOn ?? "maus",
        automationSource: "schedule"
      }, host().PREWARM_ENGINE_LEAD_MS + 3 * 60_000);
      if (outcome === "started") console.log(`[prewarm] routine ${routine.id}: engine warming`);
    },
    // 2026-10-22: ordinary routines never join the person's conversation (their
    // instructions would show there as their message): they run in a hidden
    // task and report at the end. Wait follow-ups are the exception: they work
    // in the ask chat (waitRunChat). sameConversation reuses the previous run's
    // hidden task (reports still land in the bot's one chat).
    joinConversation: (run) => {
      if (run.eventSource === "wait") return host().waitRunChat(run, directChatOf, false);
      if (run.sameConversation) return continuedConversation(host().routines?.listRuns() ?? [], run, (threadId) => Boolean(host().store.taskByThread(run.botId, threadId)));
      return null;
    },
    // A run joining a conversation that is working waits for it (queued).
    threadBusy: (botId, threadId) => host().threadBusy(botId, threadId),
    // #1516 (2026-10-28): a team goal works in the room's own visible
    // conversation, where its people read the goal, the bots' work and the
    // result, like any message in the room. Never a hidden task of its own.
    createGoalTask: (groupId) => {
      const group = host().store.group(groupId);
      return group && !group.dm ? { threadId: group.threadId } : null;
    },
    // 2026-10-15: "Disabled · 5 routines" in the conversation the change came
    // from (server/routines/routine-chat-events.ts); each viewer sees their own.
    onEnabledChanged: (routine, change) => {
      if (routine.botId) host().pageDataWatch.botChanged(routine.botId);
      if (!host().threadStillExists(change.threadId)) return;
      host().recordRoutineToggle(host().store, {
        threadId: change.threadId,
        action: change.enabled ? "enabled" : "disabled",
        atMessageId: change.messageId,
        routine: {
          id: routine.id,
          name: routine.name,
          ...(routine.botId ? { botId: routine.botId } : {}),
          ...(routine.groupId ? { groupId: routine.groupId } : {}),
          ...(routine.runAs ? { runAs: routine.runAs } : {})
        }
      });
    },
    // 2026-10-21 "Created/Updated/Deleted routine · <name>" in the
    // conversation a bot's routine change came from (server/routines/routine-chat-events.ts).
    onRoutineChanged: (routine, change) => {
      if (routine.botId) host().pageDataWatch.botChanged(routine.botId);
      if (!host().threadStillExists(change.threadId)) return;
      host().recordRoutineChange(host().store, {
        threadId: change.threadId,
        action: change.action,
        atMessageId: change.messageId,
        routine: {
          id: routine.id,
          name: routine.name,
          ...(routine.botId ? { botId: routine.botId } : {}),
          ...(routine.groupId ? { groupId: routine.groupId } : {}),
          ...(routine.runAs ? { runAs: routine.runAs } : {})
        }
      });
    },
    isResultsThread: (botId, threadId) => {
      const bot = host().store.bot(botId);
      const task = host().store.taskByThread(botId, threadId);
      // Private threads: a routine reports only into a thread of the person
      // setting it up, never into someone else's conversation.
      return Boolean(bot && !bot.hidden && task && !task.routineRunId && task.confidential !== true && host().botThreadReadable(bot, threadId, host().scopedThreadViewer(), "thread.post"));
    },
    resolveResultsThread: (routine, forceNew) => {
      // Every run reports into the routine's bot's main thread, wherever the
      // routine was made (chat, editor, API, or a teammate's request), asked
      // again for each run so results follow the person. A run still executes
      // in its own hidden task, which Run logs and Open run use.
      // 2026-10-29 (maintainer: "we are in a unified chat"): no thread of the
      // routine's own wins over the one conversation any more, a chosen one
      // ("Post results to", gone) included. Only a routine that may not
      // report there (a Cloud guest's) keeps a results thread of its own.
      // Private threads (organization server): a run that acts for a person
      // reports into a thread of theirs, never the bot's main thread.
      const runAs = host().privateThreads() && routine.runAs ? routine.runAs : undefined;
      const bot = host().store.bot(routine.botId);
      const chosen = !forceNew && routine.resultsThreadId && bot && !bot.hidden
        ? host().store.taskByThread(bot.id, routine.resultsThreadId) : undefined;
      // An automatic "<name> · Results" thread is never the person's
      // conversation (2026-10-22): marked once, as markRoutineResultsThreads
      // does at startup, so the one-conversation rule never takes it for the
      // newest topic.
      if (chosen && bot && host().legacyResultsThread(routine.name, chosen) && chosen.routineResults !== true && !chosen.routineRunId) {
        host().store.patchTask(bot.id, chosen.threadId, { routineResults: true });
      }
      // On a Cloud home a routine reports only where its writer may write: a
      // guest's (or nobody's) keeps a results conversation opened as theirs.
      const opener = undefined;
      // 2026-10-22 ("everything should be unified in a single chat
      // page"): a run for a person reports into their own conversation with
      // the bot, the one they last wrote in, not a "<name> · Results" thread.
      // A person with no conversation with this bot yet gets theirs, as
      // opening the bot would start it.
      // 2026-10-28: the one conversation (conversationThreadFor, the rule the
      // desktop and the phone read), never a thread nobody looks at.
      const main = bot && !bot.hidden ? (runAs ? host().personMainThread(bot, runAs) ?? host().ensureViewerThread(bot, runAs) : host().botMainThread(bot.id) ?? host().startConversationFor(bot)) : undefined;
      const mainAllowed = main && !host().store.isConfidentialThread(main);
      const keepChosen = chosen && !mainAllowed && !chosen.routineRunId && chosen.confidential !== true;
      if (keepChosen) return { threadId: chosen.threadId };
      if (mainAllowed) return { threadId: main, main: true };
      if (!runAs) return undefined;
      const threadId = host().store.createTask(routine.botId, `${routine.name} · Results`, false, undefined, undefined, undefined, runAs)?.threadId;
      // never a segment of the single stream nor a row under the bot
      if (threadId) host().store.patchTask(routine.botId, threadId, { routineResults: true });
      if (threadId && opener) host().threadStarters.set(threadId, opener);
      return threadId ? { threadId } : undefined;
    },
    // Those versions saved it only where a routine might report into the main
    // thread: never one someone else opened, which a guest's routine's own
    // results conversation is.
    frozenResultsThread: (botId, threadId) => host().wasOldestThread(host().store.tasks(botId), threadId) && !host().cloudGuestOpened(threadId),
    discardResultsThread: (botId, threadId) => {
      const task = host().store.taskByThread(botId, threadId);
      if (task && !task.busy && !task.routineRunId && host().store.messagesFor(threadId).length === 0) {
        host().store.deleteTask(botId, threadId);
        host().handoffs.forget(threadId);
      }
    },
    // Slice 6: a routine speaks as the person it runs as (D5); one more turn of a run goes on with it (routine-turn-options.ts)
    startTurn: startRoutineTurn(host),
    startGoal: async (groupId, threadId, prompt, coordinatorBotId, runId, _onDispatchError, run) => {
      host().startGroupTurn(groupId, prompt, undefined, undefined, "goal", undefined, {
        threadId,
        goalCoordinatorBotId: coordinatorBotId,
        goalRunId: runId,
        // The goal reads in the room as written by the person it runs as.
        ...(run ? host().routineGoalSender(run) : {}), ...routineLine(run, prompt)
      });
    },
    interruptTurn: async (botId, threadId) => {
      host().videoGenerations.cancelThread(threadId, botId);
      const bot = host().botForThread(botId, threadId);
      host().pendingDelegationWakes.delete(threadId);
      // A cancelled, timed-out or orphaned run is a Stop for its runtime work
      // too (lot 3): work never started is dropped, a teammate already at work
      // still reports, and nothing resumes the run's thread. Its turn may be
      // over already (the run waits on that work), so the interrupt below
      // would not reach it.
      if (!host().store.groupByThread(threadId)) host().noteTeammatesLeftRunning(threadId, host().coordinator.stopAwaitingDirect(threadId, "The routine run was stopped"));
      host().cancelDirectTurnDispatch(botId, threadId);
      host().revokeInternalCapabilitiesForThread(threadId);
      // The person stopped the run: as with a chat's Stop, its node stops
      // being awaited (work that never started is dropped, a teammate mid-turn
      // finishes and reports, nothing resumes the stopped run) and the cards
      // it parked on offer no action any more (decision 4).
      host().stopParkedCards(threadId);
      host().noteTeammatesLeftRunning(threadId, host().coordinator.stopAwaitingDirect(threadId));
      try {
        await host().runningTurnInstance(bot, threadId)?.adapter.interruptTurn(threadId);
      } finally {
        host().closeOpenApprovals(threadId);
      }
    },
    // Pausing a routine that waits on the person: leave a turn the person typed
    // in that conversation running (#5590).
    personTurn: (threadId) => host().turnStartFor(threadId) === "person",
    interruptGoal: host().interruptRoutineGroupGoal,
    onRunChanged: (run) => {
      if (run.botId) host().pageDataWatch.botChanged(run.botId);
      if (run.verifiesRunId && !run.problems && (run.status === "completed" || run.status === "nothing_to_report")) {
        host().recordInvestigationRecovery(run.verifiesRunId, run);
      }
      host().investigationTurns.changed(run);
      if (!host().investigationReportsFailure(run)) host().syncRoutineRunToSource(run);
      host().routineCheckFollowUps.runChanged(run);
      // #4528: by its run, so another wake of the bot keeps its own events
      if (run.proactive && run.status === "completed") proactiveWaker.noteWakeSucceeded(run.botId, run.id);
      // #4621 review: every other end of a wake settles its events too
      else if (run.proactive && proactiveWakeEndedOtherwise(run)) proactiveWaker.noteWakeEnded(run.botId, run.id);
      if (run.proactive) proactiveMetrics.noteRun(run);
      void botEventSubscriptions.publish(run);
      if (run.webhookId === host().REACH_TEAMS_WEBHOOK) void host().reachMeTeams?.runChanged(run);
    },
    onRunRequeued: (run) => {
      if (!run.threadId) return;
      host().pendingDelegationWakes.delete(run.threadId);
      // Its runtime work too (lot 3): work never started is dropped, a teammate
      // already at work reports, and nothing resumes the run it was for.
      if (!run.groupId) host().coordinator.stopAwaitingDirect(run.threadId, "The routine run starts again");
    },
    onRunNotice: (run, notice) => {
      if (host().investigationReportsFailure(run)) return;
      // #3130: a run blocked or skipped at pre-flight says why in the bot's chat
      // with the person. The same line already last in that chat is not
      // repeated (a frequent routine signed out for hours stays one line).
      for (const id of notice.threadIds) {
        try {
          const last = host().store.activePath(id).at(-1);
          if (last?.role === "bot" && last.kind === "text" && last.text === notice.text) continue;
          host().store.appendMessage(id, { role: "bot", kind: "text", text: notice.text });
        } catch (error) {
          host().reportBackgroundError(error);
        }
      }
    },
    onRunFailed: (run, alert) => {
      // 2026-11-05 (perspicax#880): a failed wake backs the bot's next wake
      // off. Who is told is the streak's rule below, a wake's as any run's.
      if (run.proactive && run.status === "failed" && run.error !== host().ROUTINE_RESTARTED) proactiveWaker.noteWakeFailed(run.botId, run.id);
      // #3695, #3990: a routine says a failure once, at the run of its streak
      // that tells the person (routineProblemToldAt: the third in a row,
      // whatever its schedule, then again only when its error changes; owner
      // rule 2026-11-18; its one summary card), and a pause of its own as always;
      // the runs before stay in its run list.
      if (host().routines) alert = host().routines.problemAlert(run, alert);
      if (run.threadId) {
        host().pendingDelegationWakes.delete(run.threadId);
        // A run a restart failed takes its teammates' work with it, before any
        // of it runs again: its results have nowhere to go, and the person is
        // told once, here, not again by a resume in the run's hidden thread.
        if (run.error === host().ROUTINE_RESTARTED) {
          if (run.groupId) host().coordinator.cancelRoom(run.groupId, run.threadId, run.error);
          else host().coordinator.cancelDirect(run.threadId, run.error);
        } else if (!run.groupId) {
          // Any other failure (a usage limit, a refused turn): the run's own
          // request stops awaiting its teammates as a Stop does, so no resume
          // lands in a failed run; a rerun of the routine asks again.
          host().coordinator.stopAwaitingDirect(run.threadId, run.error ?? "The routine run failed");
        }
      }
      const bot = host().store.bot(run.botId);
      // null: the owner was already told about this cause for this bot.
      if (!bot || host().investigationReportsFailure(run)) return;
      // Pre-flight can refuse before an execution thread exists. Keep the
      // payer's actionable card and its audience on the existing results thread.
      if (host().IDENTITY.kind === "perspicax" && run.status === "blocked" && run.readiness?.some(check => check.code === "engine_signed_out")) {
        const routine = host().routines?.getRoutine(run.routineId);
        const planned = routine ? routineReadinessBot(routine, run) ?? bot : bot;
        const instance = host().registry.get(planned.modelSelection.instanceId);
        const refusal = instance && host().orgEngineRefusal(planned, instance, host().routineRunSpeaker(run), planned.modelSelection.model);
        const threadId = run.threadId ?? run.resultsThreadId ?? run.sourceThreadId;
        if (instance && refusal && threadId) {
          const engine = host().engineDisplayName(instance);
          const access = host().accessCardFor(planned, refusal, engine);
          host().store.appendMessage(threadId, { role: "bot", kind: "access", access });
          if (alert !== null) host().tellPerson(routineRunPerson(run, bot), {
            key: `run-access:${run.id}`, kind: host().ROUTINE_RUN_SIGNAL_KIND, bot: bot.id,
            notification: { notification: host().deliverableNotification("turn-failed", bot, threadId, host().engineAccessNotice(refusal.reason, engine, refusal), { avatarUrl: bot.avatarUrl }), access, routineRunId: run.id },
          });
          console.error(`[routine] bot=${bot.id} refused: ${refusal.reason}${refusal.cause ? `/${refusal.cause}` : ""} (${instance.instanceId})`);
          return;
        }
      }
      if (alert === null) return;
      const said = alert?.detail ?? run.error;
      const detail = run.status === "blocked" && alert ? alert.detail : said ? `${run.routineName}: ${said}` : run.routineName;
      const notificationBot = host().routineSourceOwner(run)?.bot ?? bot;
      // A proactive wake or a webhook run is not "a routine": the title says which run failed.
      const runKind = run.proactive ? "proactive" as const : run.webhookId ? "webhook" as const : "routine" as const;
      const blocked = run.status === "blocked";
      const title = blocked ? host().routineRunTitle(notificationBot.name, run, "blocked") ?? "Routine blocked" : host().routineRunTitle(notificationBot.name, run, "failed");
      // #4250: told once per run and status, a restart included
      const room = host().IDENTITY.kind === "perspicax" && run.threadId ? host().store.groupByThread(run.threadId) : undefined;
      const audience = isRoom(room) ? roomIncidentAudience(host(), room, host().effectiveRunAs(run)) : undefined;
      const notice = host().deliverableNotification(blocked ? "routine-deferred" : "routine-failed", notificationBot, host().routineSourceThread(run) ?? run.threadId ?? bot.threadId, detail, title ? { title } : {});
      for (const person of audience ?? [routineRunPerson(run, notificationBot)]) {
        host().tellPerson(person, {
          key: signalKeys.runProblem(run.id, run.status), kind: host().ROUTINE_RUN_SIGNAL_KIND, bot: notificationBot.id, ...(title ? { label: title } : {}),
          notification: { notification: audience && notice ? { ...notice, audience: [person] } : notice },
        });
      }
      // 2026-10-30: the bot may look into its own failed run (never a failed wake of its own)
      // 2026-11-01: nor a restart's cut or a missed occurrence (runFailureWakesBot)
      // both read the run's words: they follow what confined it (index-leaves/botmailConfined.ts)
      const setOffBy = { runs: [run], ...(run.threadId ? { threadId: run.threadId } : {}) };
      if (host().runFailureWakesBot(run)) host().offerProactive({
        botId: bot.id, source: "run", key: `run:${run.id}`, failed: true,
        label: `${run.webhookId ? "Webhook run" : "Routine"} failed: ${host().redactSecretsInText(run.routineName).slice(0, 80)}`,
        detail: `Run ${run.id} of "${host().redactSecretsInText(run.routineName)}" failed: ${host().redactSecretsInText(said ?? "no reason given")}`,
        // a failed wake never re-wakes; a failed routine carries its runAs
        // into the wake (person isolation on shared org bots)
        ...(run.proactive ? { ownWake: true, hops: run.proactive.hops } : { hops: 0 }),
        ...(run.runAs && !run.proactive ? { runAs: run.runAs } : {}),
        ...host().botmailConfined.setOff(setOffBy)
      });
      host().reportIncident({ kind: "routine-failed", bot, threadId: run.threadId ?? bot.threadId, detail, title: host().redactSecretsInText(host().routineIncidentTitle(notificationBot.name, run)), routine: { routineId: run.routineId, ...(run.runAs ? { runAs: run.runAs } : {}) }, run: runKind, setOffBy });
    },
    onRunDeferred: (run, alert) => {
      const bot = host().store.bot(run.botId);
      if (!bot) return;
      // [D-20261207-080] the account card is the one notice for this person and
      // account. A usage limit still uses its own alert.
      if (host().namesEngine(bot.modelSelection) && accountCardCoversRoutineAlert(alert?.detail)) {
        const person = (host().effectiveBotOwner(bot) || "").trim().toLowerCase() || "server";
        if (host().signInCards.pendingKeyed(engineFallbackKey(bot.modelSelection.instanceId), person)) return;
      }
      const minutes = run.deferredAt != null && run.deferredNoticeAt != null
        ? Math.max(1, Math.round((run.deferredNoticeAt - run.deferredAt) / 60_000))
        : null;
      const detail = `${host().redactSecretsInText(run.routineName)}: ${alert?.detail ?? `target busy${minutes != null ? ` for ${minutes} minutes` : ""}`}`;
      const notificationBot = host().routineSourceOwner(run)?.bot ?? bot;
      // A waiting proactive wake or webhook run (a limit's reset, a busy target) is not "a routine" either.
      const title = host().routineRunTitle(notificationBot.name, run, "waiting");
      // #4250: the same words for the same run are told once
      host().tellPerson(routineRunPerson(run, notificationBot), {
        key: `run-deferred:${run.id}:${signalWordsTag(detail)}`, kind: host().ROUTINE_RUN_SIGNAL_KIND, bot: notificationBot.id, ...(title ? { label: title } : {}),
        notification: { notification: host().deliverableNotification("routine-deferred", notificationBot, host().routineSourceThread(run) ?? bot.threadId, detail, title ? { title } : undefined) },
      });
    },
    engineReconnect: {
      botDriver: (botId) => {
        const bot = host().store.bot(botId);
        if (!bot || !host().namesEngine(bot.modelSelection)) return null;
        const driver = host().registry.cliTarget(bot.modelSelection.instanceId)?.driverKind;
        return driver && host().isLoginDriver(driver) ? driver : null;
      },
      payer: (botId) => {
        const bot = host().store.bot(botId);
        return bot ? host().effectiveBotOwner(bot) || null : null;
      },
      // #2384: a bot's own account; a person-level check: any of their accounts
      expired: (principalId, driver, botId) => {
        if (!host().engineLogins) return false;
        const bot = botId ? host().store.bot(botId) : undefined;
        if (bot && host().namesEngine(bot.modelSelection)) return host().engineLogins.expired(principalId, driver, "primary", bot.modelSelection.instanceId);
        return host().engineLogins.expiredAny(principalId, driver);
      },
      onAheadNotify: (principalId, detail, routineNames, engineName, botIds) => {
        // #4233: the bot whose routine is due first, on the engine that expired
        const onEngine = (candidate: BotRecord) => {
          if (!host().namesEngine(candidate.modelSelection)) return false;
          const driver = host().registry.cliTarget(candidate.modelSelection.instanceId)?.driverKind;
          return Boolean(driver && host().LOGIN_ENGINE_LABEL[driver] === engineName);
        };
        const bot = botIds.map((id) => host().store.bot(id)).find((candidate): candidate is BotRecord => Boolean(candidate && onEngine(candidate)))
          ?? host().store.bots.find((candidate) => host().effectiveBotOwner(candidate) === principalId && onEngine(candidate))
          ?? host().store.bots.find(onEngine);
        if (!bot || !host().namesEngine(bot.modelSelection)) return;
        const names = routineNames.slice(0, 3).map((name) => host().redactSecretsInText(name)).join(", ");
        const more = routineNames.length > 3 ? ` (+${routineNames.length - 3} more)` : "";
        // #4233: the same keyed card as a backup taking the engine's place:
        // one card and one ring for this person and engine, whichever comes first
        try {
          host().engineFallbackCards.raiseAhead({
            botId: bot.id, ...(bot.name ? { botName: bot.name } : {}), ownerPrincipalId: host().effectiveBotOwner(bot), payerPrincipalId: principalId,
            threadId: host().botMainThread(bot.id) ?? bot.threadId,
            engine: { engine: bot.modelSelection.instanceId, name: engineName },
            detail, text: `${detail}${names ? ` Due soon: ${names}${more}.` : ""}`, title: `Reconnect ${engineName} before routines run`,
          });
        } catch (error) {
          console.error(`routine: reconnect card could not be written: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    // 2026-10-16: "Only when I'm here" (server/routines/routine-away.ts): the routine's
    // person's presence on an organization server, the page's beat on a solo one.
    presence: (routine) => routineAwayVerdict(host().effectiveRunAs(routine)),
    onAwaySkipsReported: (routine, skips) => {
      const bot = host().store.bot(routine.botId);
      if (!bot) return;
      const detail = host().awaySkipsDetail(host().redactSecretsInText(routine.name), skips);
      host().tellPerson(host().routineProblemPerson(routine), {
        // #4250: once per away period, the next one is told again
        key: signalKeys.awaySkips(routine.id, skips), kind: host().ROUTINE_RUN_SIGNAL_KIND, bot: bot.id,
        notification: { notification: host().deliverableNotification("routine-deferred", bot, bot.threadId, detail, { title: "Routines skipped while you were away" }) },
      });
    },
    // #4250: owner and engine sign-in notices, in the person's signal ledger
    signals: host().signalLedger,
    personOf: (who) => {
      if (who.runAs) return who.runAs;
      const bot = host().store.bot(who.botId);
      return bot ? host().effectiveBotOwner(bot) || undefined : undefined;
    },
  });
  host().routines = routinesArea;
  // #4579: a check's run the restart failed was reported while `routines` was
  // still being built (its card could not be found): the cards following a run
  // that already ended get their line now
  try {
    host().routineCheckFollowUps.catchUp(host().routines.listRoutines().map((routine) => routine.id), (routineId, runId) => host().routines?.runsOfRoutineAsStored(routineId).find((run) => run.id === runId));
  } catch (error) { host().reportBackgroundError(error); }
  /** #4250: whose signal ledger a run's notice is in: the run's person, else
   * the owner of the bot that tells it. */
  function routineRunPerson(run: RoutineRun, bot: BotRecord): string {
    return run.runAs || host().effectiveBotOwner(bot) || "";
  }
  // Lot E/F wiring (waits, saved-steps, loop-guard, read-and-draft): keep this block small.
  // directChatOf is defined just above RoutineManager (wait joinConversation + waits boot).
  const waitDrafted = new Map<string, Set<string>>();
  const readAndDraft = host().createReadAndDraft({
    runFor: (threadId) => host().investigationTurns.context(threadId) ?? host().routines?.runForThread(threadId) ?? null,
    adapter: (instanceId) => host().registry.get(instanceId)?.adapter,
    stale: (event) => host().shouldIgnoreProviderEvent(event),
    decide: (row) => host().appendDecision(host().DATA_DIR, row),
    release: (threadId) => {
      const bot = host().store.botByThread(threadId);
      if (bot) void host().stopDirectThread(bot.id, threadId).catch(host().reportBackgroundError);
    },
    mayDraft: (checkKey, threadId, _to) => !(waitDrafted.get(checkKey)?.has(threadId)),
    drafted: (checkKey, threadId) => {
      const set = waitDrafted.get(checkKey) ?? new Set<string>();
      set.add(threadId);
      waitDrafted.set(checkKey, set);
    }
  });
  // #5089: a Heavy expert's conversation only reads: each permission request it opens is refused here
  const heavyExpertFence = createHeavyExpertFence({
    confines: (threadId) => {
      const bot = host().store.botByThread(threadId);
      return bot ? host().store.isHeavyExpert(bot.id, threadId) : false;
    },
    adapter: (instanceId) => host().registry.get(instanceId)?.adapter,
    decide: (row) => host().appendDecision(host().DATA_DIR, row),
  });
  const waitsBoot = host().createWaitsBootstrap({
    store: host().store,
    directChat: (botId, threadId) => directChatOf(botId, threadId) && !personGone(host(), host().store.taskByThread(botId, threadId)?.ownerPrincipalId || host().effectiveBotOwner(host().store.bot(botId))),
    threadBusy: host().threadBusy,
    wrote: host().markTaskContextExternallyUpdated,
    notify: host().notify,
    enqueue: (input) => host().routines!.enqueueWebhook(input),
    // #8290: the follow-up is the turn of the person whose chat booked it, not the bot owner's
    runAs: (botId, threadId) => host().privateThreads() ? host().store.taskByThread(botId, threadId)?.ownerPrincipalId : undefined,
    cloudHome: false
  });
  const botWaits = waitsBoot.waits;
  // #2692: HEARTBEAT.md, probes first, the model only on a gap, in the bot's main chat.
  // #4250 (S5): the lines are the pre-check of the bot's « Checklist » routine
  // (code check `heartbeat`); the routine scheduler beats, no timer of its own.
  const heartbeat = new HeartbeatManager({
    bots: () => host().store.bots.filter((bot) => !bot.hidden && !host().archivedAgent(bot)).map((bot) => ({ id: bot.id, name: bot.name })),
    read: (botId) => host().readMemoryDoc(botId, HEARTBEAT_PATH).text,
    routines: () => host().routines ? {
      list: () => host().routines!.listRoutines(),
      create: (input, runAs) => host().routines!.create(input, undefined, runAs ? { runAs } : undefined),
      update: (id, patch) => host().routines!.update(id, patch)
    } : null,
    runAs: (botId) => {
      const bot = host().store.bot(botId);
      const owner = bot && host().IDENTITY.kind === "perspicax" ? (host().effectiveBotOwner(bot) || "").trim().toLowerCase() : "";
      return owner || undefined;
    },
    language: (botId) => host().briefLanguage(botId),
    muted: (botId) => host().backgroundBriefs.wakeMuted(botId, "heartbeat"),
    setMuted: (botId, muted) => { host().backgroundBriefs.setWakeMuted(botId, "heartbeat", muted); },
    settle: (botId) => settleOpenTurnFile(botId, HEARTBEAT_PATH),
    writtenConfined: (threadId) => host().botmailConfined.setOff({ threadId }).confined !== undefined, writtenForOther: (botId, threadId) => host().turnWorksForOther(botId, threadId),
  });
  // an edit of HEARTBEAT.md makes or moves its routine at once
  onMemoryChange((botId, path, written) => { if (path === HEARTBEAT_PATH) heartbeat.written(botId, written); });
  host().store.onChange((change) => {
    if (change.type === "bot" && host().store.bot(change.botId)?.busy) botWaits.noteBotBusy(change.botId);
  });
  const shellLoopGuard = host().wireLoopGuard({
    settings: host().loopGuardSettingsFrom(
      () => host().cfg,
      process.env,
      (threadId) => host().store.botByThread(threadId)?.loopGuard,
    ),
    append: (threadId, tool) => void host().store.appendMessage(threadId, { role: "bot", kind: "activity", tool }),
    live: (threadId) => {
      const bot = host().store.botByThread(threadId);
      return Boolean(bot && host().threadBusy(bot.id, threadId));
    },
    waiting: (threadId) => {
      const bot = host().store.botByThread(threadId);
      const activity = bot ? host().store.taskByThread(bot.id, threadId)?.activity : undefined;
      return activity === "waiting-on-you";
    },
    canSteer: (threadId) => {
      const bot = host().store.botByThread(threadId);
      return Boolean(bot && host().threadBusy(bot.id, threadId));
    },
    steer: async (threadId, note) => {
      const bot = host().store.botByThread(threadId);
      if (!bot) return "refused";
      const instance = host().registry.get(bot.modelSelection.instanceId);
      return (await instance?.adapter.steer?.(threadId, note).catch((): "refused" => "refused")) ?? "refused";
    },
    interrupt: async (threadId, _cause) => {
      const bot = host().store.botByThread(threadId);
      if (bot) await host().stopDirectThread(bot.id, threadId);
    },
    knownRefusal: (threadId, step) => {
      const person = turnPersonFor(threadId);
      const target = person ? refusalTarget(step) : null;
      const refusal = person && target ? host().toolRefusals.get(person, target.connector, target.tool) : undefined;
      return refusal && target ? refusalReason(target.connector, refusal) : undefined;
    },
  });
  host().subscribeLoopGuard(shellLoopGuard, (listener) => host().bus.subscribe(listener), host().shouldIgnoreProviderEvent);
  // #4720: after the loop guard, so its note reads what was known before this call
  const toolRefusalGuard = createToolRefusalGuard({
    memory: host().toolRefusals,
    person: (threadId) => turnPersonFor(threadId),
    tell: (threadId, row) => void host().store.appendMessage(threadId, { role: "bot", kind: "activity", tool: row }),
    log: (line) => console.info(line),
  });
  host().bus.subscribe((event) => {
    if (!host().shouldIgnoreProviderEvent(event)) toolRefusalGuard.onEvent(event);
  });
  // #2737: a direct turn has a settable ceiling of active minutes and steps,
  // and ends with a partial answer in the person's language, never silently.
  const directTurnBudget = wireTurnBudget({
    config: () => host().cfg,
    botByThread: (threadId) => host().store.botByThread(threadId),
    threadBusy: host().threadBusy,
    steerer: (instanceId) => {
      const adapter = host().registry.get(instanceId)?.adapter;
      return adapter?.steer ? (threadId, note) => adapter.steer!(threadId, note) : undefined;
    },
    stopDirectThread: host().stopDirectThread,
    appendMessage: (threadId, message) => host().store.appendMessage(threadId, message),
    messages: (threadId) => host().store.activePath(threadId),
    preferredLanguage: (_threadId, bot) => {
      const owner = bot ? host().recordedBotOwner(bot as BotRecord) : undefined;
      return host().languageOfPerson(owner ?? undefined);
    },
    subscribe: (listener) => host().bus.subscribe(listener),
    ignore: host().shouldIgnoreProviderEvent,
  });
  const publishRuntime = host().bus.publish.bind(host().bus);
  const savedSteps = host().createSavedSteps({
    enabled: () => host().savedStepsEnabled(host().cfg),
    bot: (id) => host().store.bot(id),
    publish: (event) => publishRuntime(event),
    engines: {
      get: (threadId) => host().runningTurnEngines.get(threadId),
      set: (threadId, engine) => { host().runningTurnEngines.set(threadId, engine); }
    },
    stopped: (threadId) => host().directRequestOwners.get(threadId)?.stopped === true,
    generation: (threadId) => host().directTurnGenerationByThread.get(threadId),
    patchMessage: (threadId, messageId, patch) => { host().store.patchMessage(threadId, messageId, patch); },
    withholdHandoff: (threadId) => host().handoffs.withhold(threadId),
    contextChanged: (botId, threadId) => {
      const owner = host().store.bot(botId);
      if (owner) host().markTaskContextExternallyUpdated(owner, threadId);
    }
  });
  host().bus.publish = ((event: RuntimeEvent) => {
    if (savedSteps.dispatch.take(event)) return;
    publishRuntime(event);
  }) as typeof bus.publish;
  host().bus.subscribe((event) => {
    if (!host().shouldIgnoreProviderEvent(event)) savedSteps.observe(event);
  });
  host().ROUTES.push(savedSteps.routes);
  return {
    localRoutineAway,
    routineRunPerson,
    subscriptionRoutine,
    botEventDestinationCheck,
    commsBus,
    routineAwayVerdict,
    routineWatchStates,
    routineWatchDeps,
    normalizeWatchForSave,
    normalizeRoutineBody,
    routineWatchEvaluator,
    proactiveProposals,
    proactiveMetrics,
    botEventSubscriptions,
    proactiveEngine,
    proactivePending,
    proactiveWaker,
    directChatOf,
    routineReadinessBot,
    routineReadinessEngine,
    refusalAccount,
    routineEngineOnceDirectoryLoaded,
    routineReadinessDeps,
    routinesArea,
    routineWallClockZone,
    routineScheduleForChat,
    waitDrafted,
    readAndDraft,
    heavyExpertFence,
    waitsBoot,
    botWaits,
    heartbeat,
    shellLoopGuard,
    toolRefusalGuard,
    directTurnBudget,
    publishRuntime,
    savedSteps,
  };
}
