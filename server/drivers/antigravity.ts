// Google Antigravity through its official ACP server. The protocol mechanics
// stay in the shared ACP core; this file only supplies Antigravity's managed
// runtime, isolated Google profile, model/mode configuration, and OAuth.
//
// The previous community `agy` print-mode bridge mutated the user's global
// ~/.gemini MCP config and could not surface interactive approvals. Official
// ACP mounts MCP servers per session and uses the same trusted approval cards
// as Sagax's other ACP engines.
import { sagaxReviewsAuto } from "./sagax-reviewer.ts";
import { join } from "node:path";
import { realpath, rm } from "node:fs/promises";
import { killCliTree, type spawnCli } from "../procs.ts";
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import { acpOffersMode } from "./acp/config-options.ts";
import { antigravityAccount } from "./antigravity-account.ts";
import type {
  DriverCreateInput,
  ModelCatalog,
  ProviderDriver,
  ProviderInstance,
  ProviderSnapshot,
} from "../contracts.ts";
import { createAcpDriver, type AcpConfig, type AcpSupport } from "./acp/core.ts";
import {
  ANTIGRAVITY_LOGIN_NOTE,
  AntigravityAuthController,
  type AntigravityAcpClient,
  antigravityProfileDirectory,
  antigravityTokenPath,
  antigravitySessionSetup,
  antigravitySignInError,
  authorizationUrlFromLine,
  noteAntigravitySignInRequired,
  antigravityProfileAuthenticated,
  prepareAntigravityProfile,
  probeAntigravityModels,
  validateAntigravityRuntime,
} from "./antigravity-acp.ts";
import {
  antigravityManagedInstallAvailable,
  installAntigravityRuntime,
  resolveAntigravityRuntime,
} from "./antigravity-runtime.ts";
import { resolveAntigravityReleaseAsset } from "./antigravity-release.ts";
import { VERIFICATION_TEMP_KEY, scheduleAntigravityTempSweep } from "./antigravity-temp.ts";
import { augmentedPath } from "../env-path.ts";

export const STATIC_ANTIGRAVITY_MODELS: ModelCatalog = {
  default: "gemini-3.8-flash-high",
  options: [
    { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
    { id: "gemini-3.8-flash-medium", label: "Gemini 3.8 Flash (Medium)" },
    { id: "gemini-3.8-flash-low", label: "Gemini 3.8 Flash (Low)" },
  ],
};

/** The harness has already applied mandatory rules to this turn's level.
 * Recheck the session's advertised values even when reusing a process. */
export function antigravityPermissionMode(fullAuto: boolean, approvalMode?: ApprovalMode, configOptions?: unknown): "yolo" | "auto_edit" | "auto" | "default" {
  if (approvalMode === "auto" && acpOffersMode(configOptions, "auto")) return "auto";
  if (fullAuto || approvalMode === "full") return "yolo";
  return approvalMode === "edits" ? "auto_edit" : "default";
}

/** Sent with every Antigravity prompt: waiting inside a turn holds it open until the silence guard
 * stops it. The tools it names are the ones the system prompt books a follow-up with (wait_until, a routine). */
export const ANTIGRAVITY_WAIT_NOTE =
  "Never keep this turn open to wait for something: no timers, sleeps or schedules inside the turn. Stop every background command you started before you reply. To look again later, use wait_until, check_back or a routine where your instructions allow it, then end your turn.";

const managedAsset = resolveAntigravityReleaseAsset();

const support: AcpSupport = {
  driverKind: "antigravityAgent",
  displayName: "Antigravity",
  models: STATIC_ANTIGRAVITY_MODELS,
  defaultCli: "agy", // migration alias: resolveAntigravityRuntime treats it as managed
  nativeSource: "antigravity.acp",
  loginNote: ANTIGRAVITY_LOGIN_NOTE,
  install: {
    docsUrl: "https://github.com/agentclientprotocol/registry/tree/main/antigravity-acp",
    ...(managedAsset
      ? { managed: { label: "Install official Antigravity", downloadBytes: managedAsset.archiveBytes } }
      : {}),
  },
  images: true,
  spawnArgs: () => [],
  selectModel: { configId: "model" },
  // Google's server reads its new-session default from this variable
  // (model_selection.get_default_model_id in agy_acp_server 1.1.1). Starting
  // on OMB's model skips a switch that re-fetches the account's model list
  // from Google: 1.3-1.8 s on every new or cold-resumed conversation.
  sessionModelEnv: "AGY_ACP_DEFAULT_MODEL",
  // configureSession sets the permission mode on every turn and nothing in
  // the launch depends on it, so an approval change keeps the process.
  sessionScopedApproval: true,
  // A live resume retains the original MCP registrations.
  restartOnMcpChange: true,
  resumeMethod: "resume",
  // A new process resuming a session opened under an older app bearer still sends that bearer.
  freshSessionOnBearerChange: true,
  clientFileSystem: true,
  async sessionOutputRoot(env, sessionId) {
    if (!env.GEMINI_HOME || !/^[\w-]+$/.test(sessionId)) return;
    // The profile may itself live under an alias. Never follow links inside it.
    const suffix = join("antigravity-acp", "brain", sessionId, ".system_generated");
    return { path: join(env.GEMINI_HOME, suffix), canonical: join(await realpath(env.GEMINI_HOME), suffix) };
  },
  redactStderr: true,
  sanitizeToolPayload: true,
  resolveModelsOnCreate: false,
  // Antigravity holds a turn open while a schedule timer or a background
  // command of its own still runs; that open connection is not always a
  // model request.
  promptNote: ANTIGRAVITY_WAIT_NOTE,
  quietConnection: "unknown",

  resolveCommand: async (env, config, instanceId) => {
    const runtime = await resolveAntigravityRuntime(config.cli, env);
    const profile = await prepareAntigravityProfile({ instanceId, runtime, baseEnv: env });
    // A process stopped by force since the last launch (an idle close that
    // outlived its grace, a crash) left its unpacked files behind. Reclaim
    // them in the background; live folders are kept.
    if (profile.tempDirectory) scheduleAntigravityTempSweep(instanceId);
    return {
      command: runtime.executablePath,
      args: process.platform === "linux" ? ["--uid="] : [],
      env: profile.environment,
    };
  },

  // Fourth argument on the shared callback is a refresh flag for other engines.
  // This driver's probe handle stays on the launch path, not on that flag.
  resolveModels: (env, config, instanceId) => loadAntigravityModels(env, config, instanceId),

  pickAuthMethod: (methods) => methods.some((method) => method.id === "oauth-personal")
    ? "oauth-personal"
    : null,
  authFailure: "fail",
  requireAuthenticationBeforeSpawn: true,
  signInRequest: {
    stderrLine: (line) => authorizationUrlFromLine(line) !== null,
    rpcError: antigravitySignInError,
    required: (env) => {
      if (env.GEMINI_HOME) noteAntigravitySignInRequired(antigravityTokenPath(env.GEMINI_HOME));
    },
  },
  classifyError: (error) => antigravitySignInError(error) ? "invalid_credentials" : undefined,
  sessionSetupParams: antigravitySessionSetup,
  isAuthenticated: async (env, config, instanceId) => {
    try {
      const runtime = await resolveAntigravityRuntime(config.cli, env);
      const profile = await prepareAntigravityProfile({ instanceId, runtime, baseEnv: env });
      return antigravityProfileAuthenticated(profile);
    } catch {
      return false;
    }
  },
  snapshot: async (env, config, instanceId): Promise<ProviderSnapshot> => {
    try {
      const runtime = await resolveAntigravityRuntime(config.cli, env);
      const profile = await prepareAntigravityProfile({ instanceId, runtime, baseEnv: env });
      const authenticated = await antigravityProfileAuthenticated(profile);
      return {
        state: "available",
        version: runtime.version,
        authenticated,
        account: authenticated ? await antigravityAccount(profile.tokenPath) : undefined,
      };
    } catch (error) {
      return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
    }
  },

  configureSession: async ({ request, sessionId, config, turn, configOptions }) => {
    const review = turn.antigravityReview;
    const offered = acpOffersMode(configOptions, "auto");
    review?.offer(offered);
    if (review) review.native = false;
    const native = turn.approvalMode === "auto" && offered && review?.allowed() && !sagaxReviewsAuto(turn.botId);
    const wanted = antigravityPermissionMode(config.fullAuto, turn.approvalMode, native ? configOptions : []);
    const apply = async (value: string) => {
      const result = await request("session/set_config_option", { sessionId, configId: "mode", value });
      const options = result?.configOptions;
      if (!Array.isArray(options)) return false;
      const available = acpOffersMode(options, "auto");
      review?.offer(available);
      return (value !== "auto" || available) && options.find((option: any) => option?.id === "mode")?.currentValue === value;
    };
    if (wanted === "auto") {
      if (await apply("auto").catch(() => false)) {
        review!.native = true;
        return;
      }
      review?.offer(false);
      if (await apply("default")) return;
      throw new Error("Antigravity did not apply default permission mode.");
    }
    if (!await apply(wanted)) throw new Error(`Antigravity did not apply ${wanted} permission mode.`);
  },
};

async function loadAntigravityModels(env: NodeJS.ProcessEnv, config: AcpConfig, instanceId: string, probe?: { signal: AbortSignal; onClient(client: AntigravityAcpClient): void }) {
  const runtime = await resolveAntigravityRuntime(config.cli, env);
  const profile = await prepareAntigravityProfile({ instanceId, runtime, baseEnv: env });
  if (!(await antigravityProfileAuthenticated(profile))) throw new Error(ANTIGRAVITY_LOGIN_NOTE);
  return probeAntigravityModels({ runtime, profile, fallbackDefault: STATIC_ANTIGRAVITY_MODELS.default, ...probe });
}

const AcpAntigravityDriver = createAcpDriver(support);

export const AntigravityDriver: ProviderDriver<AcpConfig> = {
  ...AcpAntigravityDriver,
  async create(input: DriverCreateInput<AcpConfig>): Promise<ProviderInstance> {
    const processes = new Set<ReturnType<typeof spawnCli>>();
    const probes = new Set<AbortController>();
    const probeClients = new Set<AntigravityAcpClient>();
    let signingOut = false;
    const beforeSpawn = () => {
      if (signingOut) throw new Error(ANTIGRAVITY_LOGIN_NOTE);
    };
    const base = await createAcpDriver({
      ...support,
      beforeSpawn,
      processStarted: (child) => {
        processes.add(child);
        child.once("close", () => processes.delete(child));
      },
      resolveModels: (env, config, instanceId) => {
        beforeSpawn();
        const abort = new AbortController();
        probes.add(abort);
        let client: AntigravityAcpClient | undefined;
        return loadAntigravityModels(env, config, instanceId, { signal: abort.signal, onClient: (launched) => {
          client = launched;
          probeClients.add(launched);
        } }).finally(() => {
          probes.delete(abort);
          if (client) {
            const launched = client;
            void launched.closeAndWait().then((stopped) => { if (stopped) probeClients.delete(launched); }).catch(() => {});
          }
        });
      },
    }).create(input);
    // Reclaim what a previous run of this instance left behind when it was
    // stopped by force (Windows keeps 0.34-1.26 GB per forced stop). Only
    // this instance's folder under DATA_DIR/tmp/agy, only folders whose
    // process is gone; the system temp folder is cleaned only on request.
    scheduleAntigravityTempSweep(input.instanceId);
    // The same for a runtime verification whose runtime would not stop.
    scheduleAntigravityTempSweep(VERIFICATION_TEMP_KEY);
    const auth = new AntigravityAuthController();
    let installFailure: string | undefined;
    const runtimeAndProfile = async () => {
      // Match the ACP driver's discovery/chat environment. A GUI launch's
      // raw PATH may omit an official runtime that the model picker found.
      const environment = { ...process.env, ...input.environment, PATH: augmentedPath() };
      const runtime = await resolveAntigravityRuntime(input.config.cli, environment);
      const profile = await prepareAntigravityProfile({
        instanceId: input.instanceId,
        runtime,
        baseEnv: environment,
      });
      return { runtime, profile };
    };
    return {
      ...base,
      get models() {
        return base.models;
      },
      snapshot: async () => {
        const snapshot = await base.snapshot();
        if (snapshot.state === "available") installFailure = undefined;
        // A failed first install has no promoted executable yet. Preserve
        // why it failed across closing/reopening setup in this app session.
        return snapshot.state === "unavailable" && installFailure
          ? { ...snapshot, reason: installFailure, reasonCode: undefined }
          : snapshot;
      },
      ...(antigravityManagedInstallAvailable()
        ? {
            installRuntime: async () => {
              installFailure = undefined;
              try {
                await installAntigravityRuntime({ validate: validateAntigravityRuntime });
              } catch (error) {
                installFailure = error instanceof Error ? error.message : String(error);
                throw error;
              }
            },
          }
        : {}),
      authenticationMethod: "browser",
      startAuthentication: async () => {
        const { runtime, profile } = await runtimeAndProfile();
        return auth.start(runtime, profile);
      },
      getAuthentication: async (flowId) => auth.get(flowId),
      signOut: async () => {
        signingOut = true;
        try {
          const children = [...processes];
          for (const probe of probes) probe.abort();
          await auth.stop();
          await base.adapter.stopAll();
          const stopped = await Promise.all([
            ...children.map((child) => killCliTree(child)),
            ...[...probeClients].map((client) => client.closeAndWait()),
          ]);
          if (stopped.some((ended) => !ended)) throw new Error("Antigravity did not shut down. Try signing out again.");
          await rm(antigravityTokenPath(antigravityProfileDirectory(input.instanceId)), { force: true });
        } finally { signingOut = false; }
      },
      completeAuthentication: async (flowId, callbackUrl) => auth.complete(flowId, callbackUrl),
      cancelAuthentication: async () => auth.stop(),
      dispose: async () => {
        for (const probe of probes) probe.abort();
        try { await auth.stop(); }
        finally { await base.dispose(); }
      },
    };
  },
};
