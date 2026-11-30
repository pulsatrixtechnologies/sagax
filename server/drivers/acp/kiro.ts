// Kiro CLI: Amazon's agentic CLI (D-20261115-055), plugged in through its own
// ACP server, `kiro-cli acp` (kiro.dev/docs/cli/acp). Like Droid, it has no
// npm package: the vendor's installer puts the binary on PATH, and the login
// is the CLI's own, so Settings shows the install line and the terminal
// sign-in instead of installing it itself.
//
// Verified against the release archive kirocli-universal-darwin.tar.gz 3.6.2
// on 2026-11-29 (SHA-256 d752571286636c5f69a6115d39c92e3ffb83ce91a6f6061ef19e12f280b50c21,
// the hash the ACP registry publishes): `kiro-cli --version` answers 3.6.2,
// and `kiro-cli acp` initializes protocolVersion 1 with loadSession:false,
// promptCapabilities image:false + embeddedContext:false, no session
// capabilities, and one authMethod `kiro-login` ("Run 'kiro-cli login' in a
// terminal, then reconnect to this agent"). A signed-out CLI also writes
// "Not logged in. Set the KIRO_API_KEY environment variable or run
// `kiro-cli login` first." on stderr, which is the two routes below.
//
// So: no resume flag here (Kiro keeps no ACP-loadable session; the core
// re-opens one and carries the thread), and `images: false`, because its own
// initialize says it takes neither an image nor an embedded context.
import type { ModelCatalog } from "../../contracts.ts";
import { cliSignedIn } from "./cli-sign-in.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";
import { discoverAcpModels } from "./custom-model-catalog.ts";

const EMPTY: ModelCatalog = { default: "", options: [] };

/** The picker row that leaves Kiro on the model its own configuration picked. */
const KIRO_DEFAULT = { id: "agent-default", label: "Kiro default" };

/** French, then English: the note reaches the chat as the turn's error. */
export const KIRO_LOGIN_NOTE = "Kiro CLI n'est pas connecté : lance `kiro-cli login` dans un terminal, ou définis KIRO_API_KEY. "
  + "Kiro CLI is not signed in: run `kiro-cli login` in a terminal, or set KIRO_API_KEY.";

const support: AcpSupport = {
  driverKind: "kiroAgent",
  displayName: "Kiro CLI",
  // A Kiro subscription or a Kiro API key pays for it, and neither is a Sagax
  // provider key: the CLI holds its own login, and its model list is its own.
  access: "custom",
  models: EMPTY,
  defaultCli: "kiro-cli",
  nativeSource: "kiro.acp",
  // 3.6.2's initialize advertises neither image nor embeddedContext input.
  images: false,
  loginNote: KIRO_LOGIN_NOTE,
  install: {
    command: {
      darwin: "curl -fsSL https://cli.kiro.dev/install | bash",
      linux: "curl -fsSL https://cli.kiro.dev/install | bash",
    },
    // Windows installs from Kiro's download page (or `brew install --cask
    // kiro-cli` on macOS); no one-liner is offered there rather than one
    // that cannot run.
    docsUrl: "https://kiro.dev/docs/getting-started/installation/",
    signInCommand: "kiro-cli login",
  },
  spawnArgs: () => ["acp"],
  credentialEnv: ["KIRO_API_KEY"],
  pickAuthMethod: () => null,
  // `kiro-login` is a terminal or browser sign-in the person does once; a
  // turn runs on the login the CLI already holds.
  authFailure: "continue",
  // Its own answer (cli-sign-in.ts): a signed-out CLI is not shown as ready.
  isAuthenticated: (env, config) => kiroSignedIn(env, config.cli),
  resolveModels: (env, config) => discoverAcpModels(env, config.cli, ["acp"], { passthrough: KIRO_DEFAULT, custom: true }),
  selectModel: { configId: "model", agentDefault: KIRO_DEFAULT.id, allowLegacy: true },
  // House convention for ACP harnesses: the persona rides in the prompt text.
  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

/** Signed in: a KIRO_API_KEY, or `kiro-cli whoami` names an account. */
export function kiroSignedIn(env: Record<string, string | undefined>, cli: string | undefined, run?: Parameters<typeof cliSignedIn>[3]): Promise<boolean> {
  if (env.KIRO_API_KEY?.trim()) return Promise.resolve(true);
  return cliSignedIn(cli || "kiro-cli", ["whoami", "--format", "json"], env, run);
}

export const KiroAgentDriver = createAcpDriver(support);
