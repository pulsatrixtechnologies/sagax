// Devin: the `devin` npm package ("Devin for Terminal", D-20261115-055),
// plugged in through its own ACP server, `devin acp`. It installs from npm, so
// Settings can install it on the machine running Sagax itself, the way Command
// Code does.
//
// Verified against devin 3000.15.14 from npm on 2026-11-30
// (docs/verification/named-engines.md): the package ships per-platform binaries
// as optional dependencies and no install script; `devin acp` initializes
// protocolVersion 1 with loadSession:true, promptCapabilities image:true +
// embeddedContext:true, mcpCapabilities http:true + sse, session capabilities
// list/delete/close, one authMethod `devin-browser` (a browser sign-in Sagax
// never drives inside a turn), and `_meta["cognition.ai/midTurnPrompts"]: true`
// in agentCapabilities. That last flag is the steer: a second session/prompt
// joins the running turn (./steer.ts, acpPromptSteering).
//
// Sign-in stays the CLI's: `devin auth login` once in a terminal, and the
// status is `devin auth status`, which prints "Not logged in." and exits 0 even
// signed out, so the sign-out is read from the text (cli-sign-in.ts), never
// from the exit code alone. Its credentials live in
// ~/.local/share/devin/credentials.toml (on Windows, under %APPDATA%); its
// model list is the CLI's own. The only key the CLI is documented to read for
// `devin acp` is WINDSURF_API_KEY, so that is the one a scoped turn may
// carry (and it is stripped from every other engine, provider-credential-env);
// no other variable is a Devin sign-in.
//
// The package publishes no open-source licence ("SEE LICENSE IN
// https://cognition.ai/terms-of-service"), so the public server image never
// carries it (engines.lock.json, notPreinstalled); an install the app makes
// for a person from npm is unaffected.
import type { ModelCatalog } from "../../contracts.ts";
import { cliSignedIn } from "./cli-sign-in.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";
import { discoverAcpModels } from "./custom-model-catalog.ts";
import { ENGINE_SIGN_IN_NOTES } from "../../../shared/engine-sign-in-words.ts";
import { namedEngineAccess } from "./named-engine-access.ts";

const EMPTY: ModelCatalog = { default: "", options: [] };

/** The picker row that leaves Devin on the model its own setup picked. */
const DEVIN_DEFAULT = { id: "agent-default", label: "Devin default" };

/** Devin's own flag in `initialize`'s agentCapabilities._meta: a second
 * session/prompt joins the running turn (./steer.ts reads it for this support). */
export const MID_TURN_PROMPTS = "cognition.ai/midTurnPrompts";

export const DEVIN_LOGIN_NOTE = ENGINE_SIGN_IN_NOTES.devin;

const support: AcpSupport = {
  driverKind: "devinAgent",
  displayName: "Devin",
  // Devin keeps its own sign-in and its own model list; no Sagax
  // provider key pays for it.
  access: "custom",
  models: EMPTY,
  defaultCli: "devin",
  nativeSource: "devin.acp",
  // 3000.15.14's initialize advertises image input.
  images: true,
  loginNote: DEVIN_LOGIN_NOTE,
  install: {
    command: {
      darwin: "npm install -g devin",
      linux: "npm install -g devin",
      win32: "npm install -g devin",
    },
    needsNode: true,
    docsUrl: "https://docs.devin.ai/cli",
    signInCommand: "devin auth login",
  },
  spawnArgs: () => ["acp"],
  credentialEnv: ["WINDSURF_API_KEY"],
  ...namedEngineAccess("WINDSURF_API_KEY"),
  pickAuthMethod: () => null,
  // `devin-browser` is a browser sign-in the person does once; a turn runs on
  // the login the CLI already holds.
  authFailure: "continue",
  // A message sent while a turn runs joins it as a second session/prompt, the
  // way initialize's own midTurnPrompts flag says Devin takes one.
  steer: { kind: "prompt", capability: MID_TURN_PROMPTS },
  // Its own answer (cli-sign-in.ts): a signed-out CLI is not shown as ready.
  // `devin auth status` exits 0 even signed out, so its "Not logged in." is
  // the answer that counts.
  isAuthenticated: (env, config) => devinSignedIn(env, config.cli),
  resolveModels: (env, config) => discoverAcpModels(env, config.cli, ["acp"], { passthrough: DEVIN_DEFAULT, custom: true }),
  selectModel: { configId: "model", agentDefault: DEVIN_DEFAULT.id, allowLegacy: true },
  // House convention for ACP harnesses: the persona rides in the prompt text.
  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

/** Signed in: `devin auth status` does not say "Not logged in." (its signed-out
 * answer, which it gives with exit 0). The CLI's own login is the only sign-in:
 * `devin acp` is documented to read WINDSURF_API_KEY, but a signed-out CLI with
 * that key is still read from the CLI, which is the one that answers. */
export function devinSignedIn(env: Record<string, string | undefined>, cli: string | undefined, run?: Parameters<typeof cliSignedIn>[3]): Promise<boolean> {
  return cliSignedIn(cli || "devin", ["auth", "status"], env, run);
}

export const DevinAgentDriver = createAcpDriver(support);