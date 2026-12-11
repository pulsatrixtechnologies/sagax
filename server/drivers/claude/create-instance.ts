import type { TurnModelUsage } from "../../../shared/runtime-events.ts";
/** Claude ProviderInstance create: session maps, sendTurn wiring (#1383). */
import { homedir } from "node:os";
import type { HarnessCommand } from "../../../shared/harness-commands.ts";
import { normalizeClaudeCommands } from "../../../shared/harness-commands.ts";
import type {
  DriverCreateInput,
  HarnessCommandScope,
  ModelCatalog,
  ProviderInstance,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
  TurnAccessInput,
} from "../../contracts.ts";
import { newEventId } from "../../contracts.ts";
import { decodeInjectId } from "../local-inject.ts";
import { openStartupModelCatalog, readAccountModelCache, writeAccountModelCache, writeStartupModelCache } from "../../models/startup-model-catalog.ts";
import { findCliCandidates } from "../../env-path.ts";
import { cliToLaunch, cliVersionProbe } from "../../cli-version-probe.ts";
import { execCli, killCliTree } from "../../procs.ts";
import {
  claudeSubscriptionHomeKey,
  ensureClaudeSubscriptionFresh,
  onClaudeSubscriptionRenew,
} from "../../engines/claude-subscription-refresh.ts";
import { claudeAuthRecovery } from "../claude-auth-recovery.ts";
import { probeClaudeCommands } from "../harness-command-probe.ts";
import { DRIVER_KIND, STATIC_CLAUDE_MODELS, type ClaudeCliVersion, type ClaudeConfig } from "./config.ts";
import { createKeyModelCatalogs } from "../../models/key-model-catalogs.ts";
import { liveModelListsEnabled } from "../../models/live-model-lists.ts";
import {
  accountModelsOrKept,
  ANTHROPIC_API_BASE,
  CLAUDE_MODELS_TTL_MS,
  claudeAuthKey,
  claudeEnvironmentAuth,
  claudeLoginAccountKey,
  claudeLoginAuth,
  readClaudeAccountModels,
  type AccountModelStore,
  type ClaudeModelsAuth,
} from "./account-models.ts";
import { createClaudeSessionRuntime } from "./create-instance-session.ts";
import { createSendTurn } from "./turn-send.ts";
import { buildClaudeInstanceApi } from "./instance-api.ts";

/** #6256: no row from the cloud account (its list was never read). */
const NO_CLOUD_LIST: ModelCatalog = { default: "", options: [] };

/** Module-level helpers from claude.ts (avoids leaf → parent import cycle). */
export type ClaudeCreateSupport = Record<string, any>;

export async function createClaudeInstance(
  input: DriverCreateInput<ClaudeConfig>,
  supportModule: ClaudeCreateSupport,
): Promise<ProviderInstance> {
  const {
    claudeEnvironment,
    inheritsUserConfig,
    mergeLocalInject,
    readClaudeModelCatalog,
    CLAUDE_UNUSED_COMMANDS,
    createPermissionBroker,
    claudeCliSupports,
    parseClaudeCliVersion,
    resolveClaudeTurnModel,
    applyClaudeInject,
    autoCompactWindow,
    GUEST_CLAUDE_TOOLS,
    GUEST_CLAUDE_PERMISSIONS,
    GUEST_FORBIDDEN_TOOLS,
    withWhy,
    permissionSocketPath,
    brokerSocketCandidates,
    claudeHookSettings,
    hookTokenFile,
    readClaudeAuthSettings,
    instanceClaudeAllowRules,
    remoteSupportDenyRules,
    projectMcpServers,
    agentsAllowedTools,
    CLAUDE_ACCOUNT_ENV_KEYS,
    claudeAutoAllowedTools,
    askQuestions,
    askSummary,
    parseChoices,
    questionChoices,
    permissionCommand,
    permissionPaths,
    withAbsolutePaths,
    askInputDetail,
    rebuiltSessionNotice,
    contextRenewedNotice,
    extractMcpImages,
    claudeSignInExpired,
  } = supportModule;

  const { instanceId, config } = input;
  const environment = (model?: string | null, access?: TurnAccessInput) => {
    // Slice 4: an owner's key rides as instance environment for this one
    // turn (so claudeEnvironment keeps it); a person's own subscription
    // runs from their login directory with no key at all, and so does a
    // computer's model whose payer's sign-in expired [D-20261210-021].
    const instanceEnvironment = access?.environment ? { ...input.environment, ...access.environment } : input.environment;
    const configDir = access?.claudeConfigDir || config.configDir;
    const ownFolder = access?.via === "subscription" || Boolean(access?.claudeConfigDir);
    const env = claudeEnvironment(config.managed ? undefined : model, { ...process.env, ...instanceEnvironment }, configDir, instanceEnvironment);
    // An injected model (a local server, or a computer's model relayed by
    // the org server) carries its own key in these two variables: it never
    // reaches Anthropic, so the subscription must not strip it (Ursa, 2026-11-08).
    if (ownFolder && (config.managed || !decodeInjectId(model))) {
      delete env.ANTHROPIC_API_KEY;
      delete env.ANTHROPIC_AUTH_TOKEN;
    }
    return env;
  };
  const catalogEnv = environment();
  // Say it once where a headless or source run reads its logs; the Engines
  // page carries the same warning for the desktop (claudeInheritWarning).
  if (inheritsUserConfig(catalogEnv)) {
    console.error(`claude (${instanceId}): SAGAX_CLAUDE_INHERIT_USER_CONFIG=1 — bots inherit this machine's Claude Code MCP servers, skills, hooks and CLAUDE.md on every turn; remove it unless a bot needs a user-scope server`);
  }
  let models = config.managedModels ? { default: config.managedModels[0], options: config.managedModels.map(id => ({ id, label: id })) } : STATIC_CLAUDE_MODELS;
  // #4973: the list this instance's own account offers, read live; the
  // written list until the first read succeeds, and the last good one after
  // a failed read.
  let liveOfficial: ModelCatalog | null = null;
  let liveReadAt = 0;
  let refreshing: Promise<void> | null = null;
  // M-20261119-015: a failed read (an expired sign-in, a restart) keeps the
  // list this account gave last, never the written one
  const accountStore: AccountModelStore = { read: readAccountModelCache, write: writeAccountModelCache };
  // #6256: a read was attempted and failed, and this account has no list on disk.
  let readFailed = false;
  /** #6256: the cloud list could not be read and none was kept. An empty
   * provider list removes only the provider's own rows: local models and
   * the rows written in settings are not that account's, so they stay,
   * without the cloud's issue (an `unreachable` list would take the engine
   * out of the picker). Nothing else either: no rows, and the reason. */
  const withoutCloudList = async (env: Record<string, string | undefined>): Promise<ModelCatalog> => {
    const rest = await mergeLocalInject(readClaudeModelCatalog(env, NO_CLOUD_LIST), env).catch(() => null);
    return rest?.options.length ? rest : { default: "", options: [], issue: "unreachable" };
  };
  const readLiveOfficial = async () => {
    if (!liveModelListsEnabled()) return;
    readFailed = false;
    const found = await claudeEnvironmentAuth(catalogEnv, config.configDir).catch(() => null);
    const kept = await accountModelsOrKept(`claude-instance:${instanceId}`, async () => {
      if (!found) return null;
      return readClaudeAccountModels(found.auth, STATIC_CLAUDE_MODELS, { baseUrl: found.baseUrl });
    }, accountStore);
    if (kept) {
      liveOfficial = kept;
      return;
    }
    // No sign-in is not a failed list: the engine status already says sign-in.
    if (found) readFailed = true;
  };
  const refreshModels = async () => {
    if (config.managed) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      liveReadAt = Date.now();
      await readLiveOfficial().catch(() => undefined);
      try {
        if (readFailed && !liveOfficial) {
          // #6256: nothing has been read. No cloud row; the status says why.
          models = await withoutCloudList(catalogEnv);
        } else {
          const resolved = await mergeLocalInject(readClaudeModelCatalog(catalogEnv, liveOfficial ?? STATIC_CLAUDE_MODELS), catalogEnv);
          if (resolved.options.length) {
            models = liveOfficial?.kept === "last"
              ? { ...resolved, kept: "last", issue: liveOfficial.issue ?? "unreachable" }
              : resolved;
          }
        }
      } catch {
        // Keep the last usable catalog when settings.json is unreadable.
      }
      try { writeStartupModelCache(instanceId, models); } catch { /* derived cache */ }
    })().finally(() => { refreshing = null; });
    return refreshing;
  };
  /** Read again behind the caller when the list is older than its life. */
  const refreshWhenStale = () => {
    if (config.managed || refreshing || Date.now() - liveReadAt < CLAUDE_MODELS_TTL_MS) return;
    void refreshModels().catch(() => undefined);
  };
  /** A model a turn runs that the list does not name: read the list again
   * (a model the account just gained), at most once per life of the list
   * for the same id. */
  const unknownSeen = new Map<string, number>();
  const noteModelSeen = (model: string | null | undefined) => {
    if (config.managed || !model || decodeInjectId(model) || models.options.some((option) => option.id === model)) return;
    const last = unknownSeen.get(model) ?? 0;
    if (Date.now() - last < CLAUDE_MODELS_TTL_MS) return;
    unknownSeen.set(model, Date.now());
    liveReadAt = 0;
    void refreshModels().catch(() => undefined);
  };
  // #4973: an organization person's own Claude account (their sign-in or
  // their key) lists what it offers, read live per account and kept for
  // CLAUDE_MODELS_TTL_MS; the instance's own account keeps `models`.
  const perAccount = createKeyModelCatalogs({
    fallback: () => models,
    ttlMs: CLAUDE_MODELS_TTL_MS,
    store: accountStore,
    emptyWhenUnread: true,
    issueFor: () => "unreachable",
  });
  /** A person's account never read: the same rule as the instance's own. */
  const listedOrLocal = async (env: Record<string, string | undefined>, listed: ModelCatalog) =>
    listed.options.length ? listed : withoutCloudList(env);
  const modelsForAccess = async (access: TurnAccessInput): Promise<ModelCatalog> => {
    if (config.managed || !liveModelListsEnabled()) return models;
    const env = environment(null, access);
    const sameAsInstance = async (auth: ClaudeModelsAuth) => {
      const ownAuth = await claudeEnvironmentAuth(catalogEnv, config.configDir).catch(() => null);
      return Boolean(ownAuth && claudeAuthKey(ownAuth.auth) === claudeAuthKey(auth));
    };
    const loginDir = access.via === "subscription" ? access.claudeConfigDir : undefined;
    if (loginDir) {
      // M-20261119-015: the person's own sign-in folder of this account; a
      // token past its life serves the list this folder gave last
      const login = await claudeLoginAuth(loginDir, env).catch(() => null);
      if (login && await sameAsInstance(login)) return models;
      const accountKey = claudeLoginAccountKey(loginDir);
      return listedOrLocal(env, await perAccount.forKey(accountKey, async () => {
        const auth = login ?? await claudeLoginAuth(loginDir, env).catch(() => null);
        if (!auth) return null;
        const live = await readClaudeAccountModels(auth, STATIC_CLAUDE_MODELS, { baseUrl: ANTHROPIC_API_BASE }).catch(() => null);
        return live ? mergeLocalInject(readClaudeModelCatalog(env, live), env) : null;
      }));
    }
    const own = await claudeEnvironmentAuth(env, undefined);
    if (!own || await sameAsInstance(own.auth)) return models;
    return listedOrLocal(env, await perAccount.forKey(claudeAuthKey(own.auth), async () => {
      const live = await readClaudeAccountModels(own.auth, STATIC_CLAUDE_MODELS, { baseUrl: own.baseUrl }).catch(() => null);
      return live ? mergeLocalInject(readClaudeModelCatalog(env, live), env) : null;
    }));
  };
  // A later start serves the saved list and refreshes behind listen.
  // The first run still waits so the seeded default model does not change.
  const startupModelRefresh = config.managed ? null : (await openStartupModelCatalog({
    instanceId,
    use: (catalog) => { models = catalog; },
    current: () => models,
    refresh: refreshModels,
  }))?.pending ?? null;

  // The installed CLI's version as snapshot() last read it, so a flag the
  // CLI does not know is never passed to it (CLAUDE_FLAG_FLOORS). The
  // harness snapshots every instance whenever it describes them — app
  // load, the Engines page, and right after `claude update`, which is
  // exactly when the answer changes — so a turn normally finds it filled.
  // A turn that finds it empty reads the version itself first: the
  // snapshot-refresh flag every turn passes is newer than the other context
  // controls, and an unknown flag would reject the turn. If that read
  // fails, most flags assume a current CLI; the snapshot flag needs a
  // confirmed version and autocompact a confirmed help listing.
  let cliVersion: ClaudeCliVersion | null = null;
  let cliVersionChecked = false;
  /** Absolute path of the CLI copy whose version we last accepted; re-check
   * when PATH resolves another copy (for example nvm ahead of Homebrew). */
  let cliProbedAt: string | undefined;
  // Whether `claude --help` lists --autocompact, read once per CLI version
  // by snapshot(). The flag is not in every build above its version floor
  // (2.1.129 rejects it), so the listing wins over the floor; null until
  // probed, or when the probe fails. A CLI version whose launch refused
  // the flag as an unknown option keeps it off, even after another
  // version and a rollback to it (#3302).
  let cliHasAutocompact: boolean | null = null;
  let cliHelpVersion: string | null = null;
  const autocompactRefusedBy = new Set<string>();
  const noteAutocompactRefused = (version: string | null) => {
    if (version !== null) autocompactRefusedBy.add(version);
    if (version === cliHelpVersion) cliHasAutocompact = false;
  };
  const probeVersion = cliVersionProbe(config.cli);
  const readCliVersion = async (env: NodeJS.ProcessEnv) => {
    const at = findCliCandidates(config.cli, env.PATH ?? "")[0];
    // A different absolute path means another copy of the CLI won on PATH
    // (nvm ahead of Homebrew, for example): drop the previous copy's flags
    // so the next help probe and turn args match the one we will launch.
    if (cliVersionChecked && at !== cliProbedAt) {
      cliVersion = null;
      cliVersionChecked = false;
      cliHasAutocompact = null;
      cliHelpVersion = null;
      helpRead = null;
    }
    const probe = await probeVersion(env);
    if ("version" in probe) {
      cliProbedAt = at;
      return probe;
    }
    if (cliProbedAt !== undefined && at !== cliProbedAt) {
      cliVersion = null;
      cliVersionChecked = false;
      cliHasAutocompact = null;
      cliHelpVersion = null;
      helpRead = null;
      cliProbedAt = undefined;
    }
    return probe;
  };
  // The --help read while it runs: snapshots that overlap (the server's
  // read at start and the app's first one) share it.
  let helpRead: { version: string; done: Promise<void> } | null = null;
  const readCliHelp = (version: string, env: NodeJS.ProcessEnv): Promise<void> => {
    if (helpRead?.version === version) return helpRead.done;
    const launch = cliToLaunch(config.cli, findCliCandidates(config.cli, env.PATH ?? "")[0]);
    const read = {
      version,
      done: new Promise<string | null>((resolve) => {
        execCli(launch, ["--help"], { timeout: 8000, env }, (err, stdout) => resolve(err ? null : stdout));
      }).then((help) => {
        // A read another copy's read or a failed re-probe replaced must not bring back its flags.
        if (helpRead === read) {
          cliHasAutocompact = help === null ? null : !autocompactRefusedBy.has(version) && /^\s*--autocompact\b/m.test(help);
          cliHelpVersion = version;
          helpRead = null;
        }
      }),
    };
    helpRead = read;
    return read.done;
  };
  const listeners = new Set<RuntimeEventListener>();
  // The slash commands each bot's latest live session reported in `init`,
  // per bot and account (a person's subscription may add their own
  // claude.ai connectors' prompts, never shown to anyone else).
  const liveCommands = new Map<string, { names: string[]; terminal: string[] }>();
  const liveCommandsKey = (botId: string, identity: string | undefined) => `${botId}\u0000${identity ?? ""}`;
  /** The engine's slash commands for a bot's turns: a short process with
   * the turn's folder, isolation and account (the speaker's own
   * subscription on an organization server) answers `initialize` (no
   * model call), then what the bot's live session reported is layered in. */
  const listCommands = async (scope: HarnessCommandScope): Promise<HarnessCommand[]> => {
    const access = scope.access?.via === "subscription" ? scope.access : undefined;
    const env = environment(undefined, access);
    const args: string[] = [];
    // Host MCP only when the scope asked (local operator turn); inherit env
    // alone must not skip isolation for a member (#5599).
    const strict = !scope.mcpFromUserConfig && !scope.claudeAiConnectors;
    if (strict && claudeCliSupports(cliVersion, "--strict-mcp-config")) args.push("--strict-mcp-config");
    if (claudeCliSupports(cliVersion, "--setting-sources")) args.push("--setting-sources", "project");
    if (!scope.mcpFromUserConfig && !scope.claudeAiConnectors) env.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
    if (claudeCliSupports(cliVersion, "--plugin-dir")) for (const dir of scope.pluginDirs ?? []) args.push("--plugin-dir", dir);
    const listed = (await probeClaudeCommands({ cli: config.cli, args, env, cwd: scope.cwd ?? homedir() }))
      .filter((command) => !CLAUDE_UNUSED_COMMANDS.has(command.name));
    const live = scope.botId ? liveCommands.get(liveCommandsKey(scope.botId, access?.identity)) : undefined;
    if (!live) return listed;
    const known = new Set(listed.map((command) => command.name));
    const merged = [...listed, ...normalizeClaudeCommands(live.names.filter((name) => !known.has(name) && !CLAUDE_UNUSED_COMMANDS.has(name)))];
    const terminal = new Set(live.terminal);
    return merged.map((command) => terminal.has(command.name) ? { ...command, unavailable: "interactive" as const } : command);
  };
  // one active turn per thread; a second send while busy is a caller bug
  const active = new Map<string, { stop: () => void; turnId: string; broker?: Awaited<ReturnType<typeof createPermissionBroker>> }>();

  const {
    sessions,
    warmContracts,
    warmHolds,
    heldVolatile,
    sessionConfigDirs,
    sessionFiles,
    sessionMisses,
    SESSION_IDLE_MS,
    liveApprovalModes,
    sessionFileBytes,
    stopSession,
    closeSession,
    armIdle,
    holdWarm,
    writeUser,
    controlRequest,
    applyApprovalMode,
  } = createClaudeSessionRuntime({ environment, active, instanceId });


  // A signed-out refusal is held until the first model activity, so a turn
  // that could not start rejects once its process has stopped (the harness
  // then recovers it on a backup engine), instead of reading as an answer.
  const authRecovery = claudeAuthRecovery((event: RuntimeEvent) => {
    for (const l of Array.from(listeners)) l(event);
  }, async (threadId) => {
    const session = sessions.get(threadId);
    if (!session || !(await killCliTree(session.child))) return false;
    await session.closed;
    return sessions.get(threadId) !== session;
  }, (threadId) => active.has(threadId));
  const emit = (event: RuntimeEvent) => authRecovery.emit(event);
  const base = (threadId: string, turnId: string) => ({
    eventId: newEventId(),
    provider: DRIVER_KIND,
    threadId,
    turnId,
    createdAt: new Date().toISOString(),
  });
  // retry bookkeeping lives PER THREAD, not per sendTurn call: a relaunch
  // is a fresh sendTurn, and the attempt cap must survive across launches
  const retryState = new Map<string, { attempt: number; cancelled: boolean; rebuilt?: boolean; renewed?: boolean; authRaced?: boolean }>();
  /** Logical turns already moved to a fresh session once because the
   * context filled up: a second overflow is reported, never looped. */
  const renewedTurns = new Set<string>();
  /** Threads whose last session filled up even when fresh: the next turn
   * (Retry, or any new message) starts a fresh session from the chat
   * instead of reopening that full one. */
  const freshNextTurn = new Set<string>();
  /** Cost of the full sessions a renewed turn left behind, by turn. */
  const carriedCosts = new Map<string, number>();
  /** The same, split by model. */
  const carriedModels = new Map<string, TurnModelUsage[]>();
  // #1768: when this person's Claude login home is renewed, retire idle
  // processes that still hold the previous token so they cannot race the
  // rotated refresh grant.
  const stopRenewWatch = onClaudeSubscriptionRenew((loginHome) => {
    for (const [threadId, live] of sessions) {
      if (live.turn || live.closing || live.child.exitCode !== null) continue;
      const dir = live.contract && typeof live.contract === "object" && live.contract !== null && "configDir" in live.contract
        ? (live.contract as { configDir?: string | null }).configDir
        : null;
      if (!dir || claudeSubscriptionHomeKey(dir) !== loginHome) continue;
      closeSession(threadId, "subscription renewed");
    }
  });

  /** #1768: keep the shared OAuth grant fresh before a subscription turn
   * uses the person's login home (and after a concurrent refresh race). */
  // a turn's input, or a one-shot's account and model (instance-api.ts)
  const refreshSubscriptionHome = async (turn: Pick<SendTurnInput, "access" | "model">, force = false) => {
    const loginDir = turn.access?.via === "subscription" ? turn.access.claudeConfigDir?.trim() : "";
    if (!loginDir) return { ok: true as const, renewed: false, expiresAt: null };
    return ensureClaudeSubscriptionFresh({
      loginDir,
      cli: config.cli,
      environment: environment(turn.model, turn.access),
      ...(force ? { force: true } : {}),
    });
  };

  const support = {
    inheritsUserConfig,
    claudeCliSupports,
    parseClaudeCliVersion,
    resolveClaudeTurnModel,
    applyClaudeInject,
    autoCompactWindow,
    GUEST_CLAUDE_TOOLS,
    GUEST_CLAUDE_PERMISSIONS,
    GUEST_FORBIDDEN_TOOLS,
    withWhy,
    createPermissionBroker,
    permissionSocketPath,
    brokerSocketCandidates,
    claudeHookSettings,
    hookTokenFile,
    readClaudeAuthSettings,
    instanceClaudeAllowRules,
    remoteSupportDenyRules,
    projectMcpServers,
    agentsAllowedTools,
    CLAUDE_ACCOUNT_ENV_KEYS,
    claudeAutoAllowedTools,
    askQuestions,
    askSummary,
    parseChoices,
    questionChoices,
    permissionCommand,
    permissionPaths,
    withAbsolutePaths,
    askInputDetail,
    rebuiltSessionNotice,
    contextRenewedNotice,
    extractMcpImages,
    claudeSignInExpired,
  };

  const sendTurn = createSendTurn({
    instanceId,
    input,
    config,
    environment,
    getStartupModelRefresh: () => startupModelRefresh,
    getCliVersion: () => cliVersion,
    setCliVersion: (v) => { cliVersion = v; },
    getCliVersionChecked: () => cliVersionChecked,
    setCliVersionChecked: (v) => { cliVersionChecked = v; },
    getCliProbedAt: () => cliProbedAt,
    getCliHasAutocompact: () => cliHasAutocompact,
    getCliHelpVersion: () => cliHelpVersion,
    noteAutocompactRefused,
    readCliVersion,
    sessions,
    active,
    warmContracts,
    warmHolds,
    heldVolatile,
    sessionConfigDirs,
    sessionFiles,
    sessionMisses,
    liveApprovalModes,
    retryState,
    renewedTurns,
    freshNextTurn,
    carriedCosts,
    carriedModels,
    liveCommands,
    liveCommandsKey,
    listeners,
    emit,
    base,
    stopSession,
    closeSession,
    armIdle,
    holdWarm,
    writeUser,
    controlRequest,
    applyApprovalMode,
    sessionFileBytes,
    refreshSubscriptionHome,
    SESSION_IDLE_MS,
    support,
    authRecovery,
  });


  return buildClaudeInstanceApi({
    instanceId,
    input,
    config,
    environment,
    getModels: () => { refreshWhenStale(); return models; },
    modelsForAccess,
    noteModelSeen,
    refreshSubscriptionHome,
    setModels: (m: typeof models) => { models = m; },
    refreshModels,
    startupModelRefresh,
    getCliVersion: () => cliVersion,
    setCliVersion: (v: ClaudeCliVersion | null) => { cliVersion = v; },
    getCliVersionChecked: () => cliVersionChecked,
    setCliVersionChecked: (v: boolean) => { cliVersionChecked = v; },
    getCliHasAutocompact: () => cliHasAutocompact,
    getCliHelpVersion: () => cliHelpVersion,
    readCliVersion,
    readCliHelp,
    listeners,
    liveCommands,
    liveCommandsKey,
    listCommands,
    active,
    sessions,
    warmContracts,
    warmHolds,
    heldVolatile,
    sessionFileBytes,
    stopSession,
    closeSession,
    armIdle,
    holdWarm,
    writeUser,
    controlRequest,
    applyApprovalMode,
    authRecovery,
    emit,
    base,
    stopRenewWatch,
    sendTurn,
    supportModule,
  });
}
