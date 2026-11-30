// Command Code: the `command-code` coding agent (D-20261115-055), plugged in
// through its own ACP server, `cmd acp` (commandcode.ai/docs/acp: "any editor
// that speaks the Agent Client Protocol can run Command Code as an ACP server
// via the cmd acp command"). It installs from npm, so Settings can install it
// on the machine running Sagax itself, the way Cline and Copilot do.
//
// Verified against command-code 1.93.5 from npm on 2026-11-29 (the package
// provides `cmd`, `cmdc`, `commandcode` and `command-code`): `cmd --version`
// answers 1.93.5, and `cmd acp` initializes protocolVersion 1 with
// loadSession:true, promptCapabilities image:true + embeddedContext:true,
// mcpCapabilities http:true, sessionCapabilities list/resume/close, and one
// authMethod `command-code-cli` ("Sign in once with `cmd login` in a terminal;
// this session reuses that account").
//
// The plan's own login pays for the turn; COMMAND_CODE_API_KEY is what a person
// hands the CLI when they bring their own key instead (the CLI's
// COMMAND_CODE_API_KEY_ENV_VAR, read at startup ahead of ~/.commandcode/auth.json;
// `cmd status` then says "Source: $COMMAND_CODE_API_KEY"). CMD_API_KEY, the name
// models.dev gives Command Code's provider API, is never read by the CLI.
// Its model list is the CLI's own.
import type { ModelCatalog } from "../../contracts.ts";
import { cliSignedIn } from "./cli-sign-in.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";
import { discoverAcpModels } from "./custom-model-catalog.ts";

const EMPTY: ModelCatalog = { default: "", options: [] };

/** The picker row that leaves Command Code on the model its own setup picked. */
const COMMAND_CODE_DEFAULT = { id: "agent-default", label: "Command Code default" };

/** French, then English: the note reaches the chat as the turn's error. */
export const COMMAND_CODE_LOGIN_NOTE = "Command Code n'est pas connecté : lance `cmd login` dans un terminal, ou définis COMMAND_CODE_API_KEY. "
  + "Command Code is not signed in: run `cmd login` in a terminal, or set COMMAND_CODE_API_KEY.";

const support: AcpSupport = {
  driverKind: "commandCodeAgent",
  displayName: "Command Code",
  // Command Code keeps its own sign-in and its own model list; no Sagax
  // provider key pays for it.
  access: "custom",
  models: EMPTY,
  defaultCli: "cmd",
  nativeSource: "commandcode.acp",
  // 1.93.5's initialize advertises image input.
  images: true,
  loginNote: COMMAND_CODE_LOGIN_NOTE,
  install: {
    command: {
      darwin: "npm install -g command-code",
      linux: "npm install -g command-code",
      win32: "npm install -g command-code",
    },
    needsNode: true,
    docsUrl: "https://commandcode.ai/docs/acp",
    signInCommand: "cmd login",
  },
  spawnArgs: () => ["acp"],
  credentialEnv: ["COMMAND_CODE_API_KEY"],
  pickAuthMethod: () => null,
  // `command-code-cli` reuses the terminal login; nothing to drive in a turn.
  authFailure: "continue",
  // Its own answer (cli-sign-in.ts): a signed-out CLI is not shown as ready.
  isAuthenticated: (env, config) => commandCodeSignedIn(env, config.cli),
  resolveModels: (env, config) => discoverAcpModels(env, config.cli, ["acp"], { passthrough: COMMAND_CODE_DEFAULT, custom: true, variants: true }),
  selectModel: { configId: "model", agentDefault: COMMAND_CODE_DEFAULT.id, allowLegacy: true },
  modelVariants: true,
  // House convention for ACP harnesses: the persona rides in the prompt text.
  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

/** Signed in: a COMMAND_CODE_API_KEY, or `cmd status --json` says authenticated. */
export function commandCodeSignedIn(env: Record<string, string | undefined>, cli: string | undefined, run?: Parameters<typeof cliSignedIn>[3]): Promise<boolean> {
  if (env.COMMAND_CODE_API_KEY?.trim()) return Promise.resolve(true);
  return cliSignedIn(cli || "cmd", ["status", "--json"], env, run);
}

export const CommandCodeAgentDriver = createAcpDriver(support);
