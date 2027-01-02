import { createAcpDriver, type AcpSupport } from "./core.ts";
import { discoverAcpModels } from "./custom-model-catalog.ts";

interface CodingAgent {
  driverKind: string;
  displayName: string;
  cli: string;
  argument: string;
  packageName: string;
  mode: string;
  fullMode: string;
  loginNote: string;
  deviceSignIn?: AcpSupport["deviceSignIn"];
  isAuthenticated: AcpSupport["isAuthenticated"];
}

/** Terminal sign-in, session model selection and explicit per-turn permission mode. */
export function codingAgent(agent: CodingAgent) {
  const install = `npm install -g ${agent.packageName}`;
  const args = [agent.argument];
  const passthrough = { id: "agent-default", label: agent.displayName };
  return createAcpDriver({
    driverKind: agent.driverKind,
    displayName: agent.displayName,
    nativeSource: `${agent.cli}.acp`,
    defaultCli: agent.cli,
    images: true,
    install: {
      command: { darwin: install, linux: install, win32: install },
      docsUrl: `https://www.npmjs.com/package/${agent.packageName}`,
      needsNode: true,
      signInCommand: `${agent.cli} login`,
    },
    spawnArgs: () => [...args],
    pickAuthMethod: () => null,
    authFailure: "continue",
    loginNote: agent.loginNote,
    deviceSignIn: agent.deviceSignIn,
    isAuthenticated: agent.isAuthenticated,
    models: { default: passthrough.id, options: [passthrough] },
    resolveModelsOnCreate: false,
    resolveModels: (env, config) => discoverAcpModels(env, config.cli, args, { passthrough, variants: true, exitGraceMs: 1000 }),
    selectModel: { configId: "model", agentDefault: passthrough.id },
    modelVariants: true,
    sessionScopedApproval: true,
    async configureSession({ request, sessionId, config }) {
      const value = config.fullAuto ? agent.fullMode : "default";
      const reply = await request("session/set_config_option", { sessionId, configId: agent.mode, value });
      const mode = reply?.configOptions?.find((option: { id?: string }) => option.id === agent.mode);
      if (mode?.currentValue !== value) throw new Error(`${agent.displayName} did not confirm permission mode ${value}.`);
    },
    buildPromptText: (turn) => [turn.system, turn.text].filter(Boolean).join("\n\n"),
  });
}
