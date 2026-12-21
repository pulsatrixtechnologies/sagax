/** ACP ProviderInstance factory. */
import { PROVIDER_CREDENTIAL_ENV, stripControlPlaneEnv, WORKSPACE_CREDENTIAL_ENV } from "../../config.ts";
import { openStartupModelCatalog, readAccountModelCache, writeAccountModelCache, writeStartupModelCache } from "../../models/startup-model-catalog.ts";
import { createKeyModelCatalogs } from "../../models/key-model-catalogs.ts";
import { applyAcpAccess } from "./apply-access.ts";
import { DeviceAuthController, deviceAuthInstanceSurface } from "../device-auth.ts";
import { LinkSignInController } from "../link-sign-in.ts";
import { killCliTree, spawnCli } from "../../procs.ts";
import { sanitizeAcpToolMessage } from "./helpers.ts";
import type {
  DriverCreateInput,
  ModelCatalog,
  ProviderInstance,
  RuntimeEvent,
  RuntimeEventListener,
  TurnAccessInput,
  TurnImageInput,
} from "../../contracts.ts";
import { harnessAnswerSource, newEventId } from "../../contracts.ts";
import { augmentedPath } from "../../env-path.ts";
import { appendNative } from "../native.ts";
import { armIdleClose, sessionIdlePolicy, stopIdleClose } from "../session-idle.ts";
import { sessionBearers } from "./session-bearers.ts";
import { createSendTurn } from "./turn-send.ts";
import { noteEngineClosed } from "./turn-latency.ts";
import { createAcpMcp } from "./instance-mcp.ts";
import { createInstanceText } from "./instance-text.ts";
import { createOpenSession } from "./session-open.ts";
import { createSettle, createStartQuietWatch } from "./session-lifecycle.ts";
import type {
  AcpAskFinish,
  AcpConfig,
  AcpSession,
  AcpSupport,
} from "./types.ts";
import { reportBackgroundError } from "../../background-error.ts";

export async function createAcpInstance(
  support: AcpSupport,
  input: DriverCreateInput<AcpConfig>,
  opts: {
    DRIVER_KIND: string;
    SOURCE: string;
    DENY_TIMEOUT_NOTE: string;
    QUESTION_NO_MATCH_NOTE: string;
  },
): Promise<ProviderInstance> {
  const { DRIVER_KIND, SOURCE, DENY_TIMEOUT_NOTE, QUESTION_NO_MATCH_NOTE } = opts;

  const { instanceId, config } = input;
  const childEnv = (activeConfig = config) => {
    const env: Record<string, string | undefined> = {
      ...process.env,
      ...input.environment,
      PATH: augmentedPath(),
    };
    const allowedCredentials = new Set(support.credentialEnv ?? []);
    // two lists, one rule: foreign PROVIDER keys must not flip a CLI's
    // billing off its own login, and WORKSPACE credentials (boat token,
    // voice key, …) are the harness's secrets — riding along in
    // `...process.env` is not a grant. A driver keeps only what its
    // credentialEnv allowlist names.
    for (const key of [...PROVIDER_CREDENTIAL_ENV, ...WORKSPACE_CREDENTIAL_ENV]) {
      if (!allowedCredentials.has(key)) delete env[key];
    }
    // The operator's own secrets are outside any driver's allowlist.
    stripControlPlaneEnv(env);
    support.transformEnv?.(env, activeConfig, instanceId, input.environment);
    return env;
  };
  let models: ModelCatalog = support.models;
  // Models this account itself offered (see sessionModelEnv): the
  // discovered catalog, never the static one, or a live session's list.
  let accountModels: ReadonlySet<string> | null = null;
  // #6256: a read that answered. A later failure keeps that list and marks it.
  let liveList = false;
  const refreshModels = async (fresh = true) => {
    if (!support.resolveModels) return;
    try {
      const resolved = await support.resolveModels(childEnv(), config, instanceId, fresh);
      if (resolved.options.length) {
        models = resolved;
        liveList = true;
        accountModels = new Set(resolved.options.map((option) => option.id));
      } else if (liveList) {
        models = { ...models, kept: "last", issue: "unreachable" };
      }
    } catch {
      // Keep the last usable catalog when an optional discovery source is down.
      if (liveList) models = { ...models, kept: "last", issue: "unreachable" };
    }
    // Only a list a read answered for is kept on disk. A seeded list is not
    // a read, so a later start does not treat it as the last good one.
    if (liveList || models.kept === "last") {
      try { writeStartupModelCache(instanceId, models); } catch { /* derived cache */ }
    }
  };
  // A later start serves the saved list and refreshes behind listen.
  // The first run still waits so the seeded default model does not change.
  // Engines with no resolver (custom ACP) and Antigravity
  // (resolveModelsOnCreate: false) stay on the instant path.
  let startupModelRefresh: Promise<void> | null = null;
  if (support.resolveModels && support.resolveModelsOnCreate !== false) {
    startupModelRefresh = (await openStartupModelCatalog({
      instanceId,
      use: (catalog) => { models = support.startupCatalogOverlay?.(catalog, childEnv()) ?? catalog; liveList = true; },
      current: () => models,
      refresh: refreshModels,
    }))?.pending ?? null;
  } else if (support.resolveModelsOnCreate !== false) {
    await refreshModels();
  }
  // #4416: an organization person's own key lists what their account
  // offers, in the environment a turn on that access gets (applyAcpAccess);
  // the instance's own key keeps the instance's list.
  const perKey = createKeyModelCatalogs({
    fallback: () => support.models,
    emptyWhenUnread: true,
    issueFor: () => "unreachable",
    store: { read: readAccountModelCache, write: writeAccountModelCache },
  });
  const modelsForAccess = async (access: TurnAccessInput): Promise<ModelCatalog> => {
    const env = childEnv();
    const own = support.accountModelKey?.(env)?.trim() ?? "";
    applyAcpAccess(env, support, DRIVER_KIND, access, input.environment);
    const key = support.accountModelKey?.(env)?.trim() ?? "";
    if (!key || key === own || !support.resolveModels) return models;
    const resolve = support.resolveModels;
    return perKey.forKey(key, async () => resolve(env, config, instanceId));
  };
  const deviceSignIn = support.deviceSignIn
    ? new DeviceAuthController(support.deviceSignIn, { cli: config.cli, environment: () => childEnv(), onAuthenticated: refreshModels })
    : null;
  const linkSignIn = support.linkSignIn
    ? new LinkSignInController(support.linkSignIn, { cli: config.cli, environment: () => childEnv(), onAuthenticated: refreshModels })
    : null;
  const listeners = new Set<RuntimeEventListener>();
  /** Threads whose native session ran out of context room: the next turn
   * (Retry) starts a fresh session from the chat's rebuild instead of
   * reopening the already-full one (server/context/context-renewal.ts). */
  const freshNextTurn = new Set<string>();
  let disposing = false;
  const requireRunning = () => {
    if (disposing) throw new Error(`${support.displayName} is shutting down`);
  };
  interface Turn {
    stop: () => void;
    interrupt: () => void;
    turnId: string;
    asks: Map<string, AcpAskFinish>;
  }
  const active = new Map<string, Turn>();
  // One live agent process per thread, kept across turns — the Claude
  // driver's pool. The ACP handshake (initialize, authenticate) and the
  // native session are established once; a later turn on the same spawn
  // contract prompts the live session instead of paying the handshake
  // again. An idle session closes after SESSION_IDLE_MS of quiet.
  const sessions = new Map<string, AcpSession>();
  // A call's warm in flight per thread (warmOnly): a real turn waits
  // for it instead of racing it on the same process.
  const warming = new Map<string, Promise<void>>();
  // The last configureSession notice shown per thread (see notice below).
  const threadNotices = new Map<string, string>();
  // Closing removes a session from the pool, not its native writer lease.
  // Retain every closing Qwen child until its process tree is gone, even
  // when Stop or a failed turn lets another turn start during cleanup.
  const retiring = new Map<string, Set<ReturnType<typeof spawnCli>>>();
  const retireChild = async (threadId: string, child: ReturnType<typeof spawnCli>): Promise<boolean> => {
    let children = retiring.get(threadId);
    if (!children) retiring.set(threadId, children = new Set());
    children.add(child);
    const stopped = await killCliTree(child);
    if (stopped) {
      children.delete(child);
      if (!children.size && retiring.get(threadId) === children) retiring.delete(threadId);
    }
    return stopped;
  };
  const { idleMs: SESSION_IDLE_MS } = sessionIdlePolicy("ACP");

  const closeSession = (threadId: string, why: string) => {
    const session = sessions.get(threadId);
    if (!session || session.closing) return;
    if (process.env.SAGAX_ACP_REUSE_DIAG === "1") console.error(`[acp-reuse-diag] closeSession thread=${threadId.slice(0, 8)} why=${why}`);
    // #4394: the next turn's spawn says why (spawnWhy)
    noteEngineClosed(threadId, why);
    session.closing = true;
    session.budget?.retiring();
    stopIdleClose(`${instanceId}\0${threadId}`, session.idleTimer);
    session.idleTimer = null;
    appendNative(threadId, { dir: "out", source: SOURCE, msg: { close: why } });
    // a new turn must never adopt a closing session
    sessions.delete(threadId);
    session.acp.close();
    // EOF is not a guaranteed exit signal. Qwen must be tracked before
    // another turn can resume its history; other agents keep their grace.
    try {
      session.child.stdin.end();
    } catch {}
    if (support.restartOnMcpChange) void retireChild(threadId, session.child).catch(reportBackgroundError);
    else {
      const kill = setTimeout(() => {
        void killCliTree(session.child).catch(reportBackgroundError);
      }, 5_000);
      kill.unref?.();
    }
  };
  const armIdle = (threadId: string) => {
    const session = sessions.get(threadId);
    if (!session) return;
    stopIdleClose(`${instanceId}\0${threadId}`, session.idleTimer);
    session.idleTimer = armIdleClose(`${instanceId}\0${threadId}`, SESSION_IDLE_MS, {
      close: () => closeSession(threadId, "idle"),
      idle: () => sessions.get(threadId) === session && !session.closing && !session.current,
    });
    session.budget?.idle();
  };
  // "Always allow this session", remembered by the driver when the agent
  // offered no `allow_always` of its own: the exact operations (kind,
  // title, command, input, locations) a person allowed for the session,
  // per thread. A repeat is answered the way they did, once, for as long
  // as the native session lasts. A generic title with no input identifies
  // nothing and is never remembered.
  const sessionAllows = new Map<string, Set<string>>();
  const bearers = sessionBearers(support.freshSessionOnBearerChange === true);

  const emit = (event: RuntimeEvent) => {
    for (const listener of listeners) listener(event);
  };

  // ACP content blocks may carry a complete raster image inline. Keep the
  // bytes on the wire, but never duplicate megabytes of base64 into the
  // provider-native diagnostic log in either direction.
  const nativeLogMessage = (msg: any): unknown => {
    let redacted = msg;
    if (support.builtinMcpHttp && Array.isArray(msg?.params?.mcpServers)) {
      redacted = { ...msg, params: { ...msg.params, mcpServers: msg.params.mcpServers.map(({ name, type }: { name: string; type?: string }) => ({ name, type })) } };
    }
    const prompt = msg?.method === "session/prompt" ? msg?.params?.prompt : null;
    if (Array.isArray(prompt)) {
      redacted = {
        ...msg,
        params: {
          ...msg.params,
          prompt: prompt.map((content: any) =>
            content?.type === "image" && typeof content.data === "string"
              ? { ...content, data: `[image data: ${content.data.length} base64 chars]` }
              : content
          ),
        },
      };
    }
    if (support.signInRequest?.rpcError(msg?.error)) {
      redacted = { jsonrpc: "2.0", id: msg.id, error: { code: msg.error.code, message: support.loginNote } };
    }
    const content = redacted?.params?.update?.content;
    if (
      redacted?.method !== "session/update" ||
      redacted?.params?.update?.sessionUpdate !== "agent_message_chunk" ||
      content?.type !== "image" ||
      typeof content.data !== "string"
    ) return support.sanitizeToolPayload ? sanitizeAcpToolMessage(redacted) : redacted;
    redacted = {
      ...redacted,
      params: {
        ...redacted.params,
        update: {
          ...redacted.params.update,
          content: { ...content, data: `[image data: ${content.data.length} base64 chars]` },
        },
      },
    };
    return support.sanitizeToolPayload ? sanitizeAcpToolMessage(redacted) : redacted;
  };
  const base = (threadId: string, turnId: string) => ({
    eventId: newEventId(),
    provider: DRIVER_KIND,
    threadId,
    turnId,
    createdAt: new Date().toISOString(),
  });

  // A session that ignores session/cancel keeps working, and EOF on stdin
  // does not stop it either. Only the end of its process stops it. Await
  // that before settling so a failed kill is stop_failed, not a clean cancel.
  const endUncancelled = async (threadId: string, session: AcpSession): Promise<boolean> => {
    const { child } = session;
    const turnId = session.current?.turnId;
    closeSession(threadId, "cancel-timeout");
    const ended = await retireChild(threadId, child).catch(() => false);
    if (ended) return true;
    if (turnId) {
      emit({
        ...base(threadId, turnId), type: "runtime.error",
        message: `${support.displayName} ignored Stop and its process could not be ended`,
      });
    }
    return false;
  };

  const { acpMcpServers } = createAcpMcp({
    support, DENY_TIMEOUT_NOTE, sessions, emit, base,
  });
  const startQuietWatch = createStartQuietWatch({ support, emit, base });
  const settle = createSettle({
    support, DRIVER_KIND, emit, base, active, sessions, armIdle,
  });
  const openSession = createOpenSession({
    support, DRIVER_KIND, SOURCE, DENY_TIMEOUT_NOTE, QUESTION_NO_MATCH_NOTE,
    emit, base, sessionAllows, active, sessions, settle, nativeLogMessage,
  });

  const sendTurn = createSendTurn({
    support, DRIVER_KIND, config, instanceId,
    childEnv, requireRunning,
    getStartupModelRefresh: () => startupModelRefresh,
    sessions, warming, active, freshNextTurn, sessionAllows, sessionBearers: bearers, threadNotices,
    retiring, retireChild, openSession, closeSession, endUncancelled, armIdle, settle, emit, base,
    acpMcpServers, startQuietWatch,
    getModels: () => models,
    getAccountModels: () => accountModels,
    setAccountModels: (next: ReadonlySet<string> | null) => { accountModels = next; },
    instanceEnvironment: input.environment,
  });

  const { snapshot, generateMemoryText, reviewPermission } = createInstanceText({
    support, config, instanceId, childEnv,
    driverKind: DRIVER_KIND,
    instanceEnvironment: input.environment,
    getModels: () => models,
    getStartupModelRefresh: () => startupModelRefresh,
  });

  const steerImages = support.images === true && !!support.steer && "kind" in support.steer && support.steer.kind === "prompt";
  return {
    instanceId,
    driverKind: DRIVER_KIND,
    displayName: input.displayName,
    ...(support.backgroundText === false ? {} : { generateMemoryText, reviewPermission }),
    enabled: input.enabled,
    get models() {
      return models;
    },
    refreshModels: support.resolveModels ? refreshModels : undefined,
    ...(support.resolveModels && support.accountModelKey ? { modelsForAccess } : {}),
    ...(startupModelRefresh ? { startupModelRefresh } : {}),
    ...(deviceSignIn && support.deviceSignIn ? deviceAuthInstanceSurface(deviceSignIn, support.deviceSignIn) : linkSignIn ? {
      authenticationMethod: "open-link" as const,
      startAuthentication: () => linkSignIn.start(),
      getAuthentication: (flowId: string) => linkSignIn.get(flowId),
      cancelAuthentication: () => linkSignIn.cancel(),
    } : {}),
    snapshot,
    adapter: {
      provider: DRIVER_KIND,
      capabilities: {
        sessionModelSwitch: "unsupported",
        agentsMcp: true,
    customMcp: true,
    // the facade of a server on their own computer gets the turn's egress proxy (facadeNetworkEnv)
    ownComputerMcp: true,
        computerMcp: true,
        browserMcp: true,
        dataMcp: true,
        images: support.images !== false,
        nativeImageInput: support.images === true,
        ...(steerImages ? { steerImages } : {}),
        effortLevels: support.effortLevels,
        modelVariants: support.modelVariants === true,
        // Sagax supplies a per-bot approvalMode on every harness
        // turn, which safely overrides a legacy instance fullAuto value.
        // Direct adapter calls that omit it still fail closed in sendTurn.
        localComputerMcp: true,
        ...(support.withholdsHostTools ? { withholdsHostTools: true as const } : {}),
        ...(support.warmSession ? { warmSession: true } : {}),
        ...(support.steer ? { queueing: true } : {}),
      },
      sendTurn,
      interruptTurn: async (threadId) => active.get(threadId)?.interrupt(),
      ...(support.steer ? {
        steer: async (threadId: string, text: string, options?: { images?: readonly TurnImageInput[] }) =>
          options?.images?.length && !steerImages ? "refused" as const
            : await sessions.get(threadId)?.current?.steering?.steer(text, options?.images) ?? "refused",
      } : {}),
      respondToRequest: async (threadId, requestId, decision) => {
        const turn = active.get(threadId);
        const finish = turn?.asks.get(requestId);
        if (!finish) return "unavailable"; // settled, timed out, or turn gone
        return finish(decision.behavior, harnessAnswerSource(decision), decision.message, decision.always === true);
      },
      hasSession: (threadId) => active.has(threadId),
      enginePid: (threadId) => (active.has(threadId) ? sessions.get(threadId)?.child.pid : undefined),
      releaseWarmSession: (threadId) => {
        const live = sessions.get(threadId);
        // A running turn owns the process. Hangup closes only an idle
        // one, including the process kept warm between call turns.
        if (!live || live.current || live.closing || active.has(threadId)) return;
        const child = live.child;
        closeSession(threadId, "call ended");
        // #8462: resolves once the process has exited, so a folder it runs
        // in can be removed (Windows refuses a live process's cwd).
        return new Promise<void>((resolve) => {
          if (child.exitCode !== null) { resolve(); return; }
          child.once("close", () => resolve());
        });
      },
      stopAll: async () => {
        for (const { stop } of active.values()) stop();
        // idle pooled sessions have no running turn — close them too
        for (const threadId of Array.from(sessions.keys())) closeSession(threadId, "stopAll");
        for (const [threadId, children] of retiring) {
          for (const child of children) void retireChild(threadId, child).catch(reportBackgroundError);
        }
      },
      onEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    dispose: async () => {
      disposing = true;
      await deviceSignIn?.dispose();
      await linkSignIn?.dispose();
      const disposingSessions = Array.from(sessions);
      for (const { stop } of active.values()) stop();
      // Settle each running turn before the listeners go: its streamed partial reply is kept, and the turn ends as cancelled.
      for (const [threadId, session] of disposingSessions) {
        closeSession(threadId, "dispose");
        settle(threadId, session, true, "cancelled");
      }
      for (const [threadId, children] of retiring) {
        for (const child of children) void retireChild(threadId, child).catch(reportBackgroundError);
      }
      listeners.clear();
    },
  };

}
