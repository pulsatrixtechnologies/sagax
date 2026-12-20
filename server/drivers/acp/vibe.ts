// Mistral Vibe: Mistral AI's open-source coding agent (D-20261115-055), run
// through `vibe-acp`, the ACP entry point its install ships. Unlike every
// other harness here, `vibe-acp` IS the ACP server: it takes no subcommand
// (its own help lists -h, -v and --setup only), so spawnArgs is empty.
//
// Verified against the release archive vibe-acp-darwin-aarch64-3.1.4 on
// 2026-11-29 (SHA-256 4492735d66b615cb321e19e762199df957744ff9f8e7cccaf39fbebd55cad8a0,
// the hash the ACP registry publishes): `vibe-acp --version` answers 3.1.4,
// and initialize reports protocolVersion 1, loadSession:true,
// promptCapabilities image:true + embeddedContext:true, sessionCapabilities
// list/fork/close, and one authMethod `browser-auth` (a Mistral AI Studio
// sign-in in a browser, which Sagax never drives inside a turn). The model
// list is Vibe's own (its account, its config.toml), so nothing ships here:
// Refresh asks the CLI over ACP, and one row leaves its pick alone until then.
//
// Sign-in stays the CLI's: `vibe` once in a terminal, or MISTRAL_API_KEY,
// which is the route Mistral's own ACP setup documents (docs/acp-setup.md,
// "necessary if you setup Mistral Vibe manually"). Vibe keeps its key in
// $VIBE_HOME/.env (default ~/.vibe), loaded at startup.
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { readAtRestTextSync } from "../../encryption/content-at-rest.ts";

import type { ModelCatalog } from "../../contracts.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";
import { acpAuthenticated, discoverAcpModels } from "./custom-model-catalog.ts";
import { ENGINE_SIGN_IN_NOTES } from "../../../shared/engine-sign-in-words.ts";
import { namedEngineAccess } from "./named-engine-access.ts";

const EMPTY: ModelCatalog = { default: "", options: [] };

/** The picker row that leaves Vibe on the model its own setup picked. */
const VIBE_DEFAULT = { id: "agent-default", label: "Mistral Vibe default" };

/** Detect the credentials available to the CLI without exposing their values. */
export function vibeSignedIn(env: Record<string, string | undefined>): boolean {
  if (env.MISTRAL_API_KEY?.trim()) return true;
  const home = env.VIBE_HOME || (process.platform === "win32" ? env.USERPROFILE : env.HOME) || homedir();
  const path = join(env.VIBE_HOME ? home : join(home, ".vibe"), ".env");
  try {
    return Boolean(parseEnv(readAtRestTextSync(path)).MISTRAL_API_KEY?.trim());
  } catch {
    return false;
  }
}

export const VIBE_LOGIN_NOTE = ENGINE_SIGN_IN_NOTES.vibe;

const support: AcpSupport = {
  driverKind: "vibeAgent",
  displayName: "Mistral Vibe",
  // Its sign-in and its model list live in the CLI: no Sagax key pays for it,
  // and there is no first-party cloud catalog to list.
  access: "custom",
  models: EMPTY,
  defaultCli: "vibe-acp",
  nativeSource: "vibe.acp",
  // initialize advertises it (verified on 3.1.4), so a referenced image rides.
  images: true,
  loginNote: VIBE_LOGIN_NOTE,
  install: {
    command: {
      darwin: "curl -LsSf https://mistral.ai/vibe/install.sh | bash",
      linux: "curl -LsSf https://mistral.ai/vibe/install.sh | bash",
      win32: "uv tool install --python 3.14 mistral-vibe",
    },
    docsUrl: "https://docs.mistral.ai/vibe/code/overview",
    signInCommand: "vibe",
  },
  // The binary speaks ACP on stdio with no mode flag (see the header note).
  spawnArgs: () => [],
  credentialEnv: ["MISTRAL_API_KEY"],
  ...namedEngineAccess("MISTRAL_API_KEY", "VIBE_HOME"),
  pickAuthMethod: () => null,
  // `browser-auth` opens Mistral AI Studio in a browser; a turn runs on the
  // login the CLI already holds, and anything else is the turn's to report.
  authFailure: "continue",
  isAuthenticated(env, config) {
    const home = env.VIBE_HOME || join((process.platform === "win32" ? env.USERPROFILE : env.HOME) || homedir(), ".vibe");
    let mechanism = env.VIBE_AUTH_MECHANISM?.trim();
    if (!mechanism) {
      try {
        mechanism = JSON.parse(readAtRestTextSync(join(home, "auth_mechanism.json")))?.mechanism;
      } catch { /* Older profiles only have a key. */ }
    }
    return mechanism === "oidc" ? acpAuthenticated(env, config.cli) : vibeSignedIn(env);
  },
  resolveModels: (env, config) => discoverAcpModels(env, config.cli, [], { passthrough: VIBE_DEFAULT, custom: true, variants: true }),
  selectModel: { configId: "model", agentDefault: VIBE_DEFAULT.id, allowLegacy: true },
  modelVariants: true,
  // House convention for ACP harnesses: the persona rides in the prompt text.
  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

export const VibeAgentDriver = createAcpDriver(support);
