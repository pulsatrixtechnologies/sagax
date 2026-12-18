// The provider credential names a spawned engine must not inherit, and the
// subset OpenCode reads from its environment. Kept out of config.ts, which the
// file-size ratchet caps (scripts/testing/file-size-ratchet.test.ts);
// config.ts re-exports both, so importers are unchanged.

/** Env names a provider CLI might read as its own billing identity. A spawned
 * engine keeps only what its driver explicitly allows: a foreign key riding
 * along in `...process.env` must not flip a subscription CLI onto
 * pay-as-you-go billing the user never granted. */
export const PROVIDER_CREDENTIAL_ENV = [
  "CLINE_API_KEY",
  "ANTHROPIC_API_KEY",
  "FACTORY_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "KIMI_API_KEY",
  "MOONSHOT_API_KEY",
  "MINIMAX_API_KEY",
  "OPENAI_API_KEY",
  "OPENCODE_API_KEY",
  "XAI_API_KEY",
  "MISTRAL_API_KEY",
  "CEREBRAS_API_KEY",
  "GROQ_API_KEY",
  "META_API_KEY",
  "DEEPSEEK_API_KEY",
  "CURSOR_API_KEY",
  "CURSOR_AUTH_TOKEN",
  // #5700: the keys Kiro CLI and Command Code read (kiro-cli 3.6.2's
  // signed-out stderr, Command Code 1.93.5's COMMAND_CODE_API_KEY_ENV_VAR),
  // so a key exported for one of them never reaches another engine.
  // WINDSURF_API_KEY the same way for Devin (acp/devin.ts): the Devin CLI
  // reads it for `devin acp`, and its own credentials otherwise, so a key on
  // the host must never reach another person's Devin turn.
  "KIRO_API_KEY",
  "COMMAND_CODE_API_KEY",
  "WINDSURF_API_KEY",
] as const;

/** Run after workspace filtering so explicitly configured provider keys that
 * share a workspace variable name can still reach their own instance. */
export function applyInstanceProviderCredentials(
  env: NodeJS.ProcessEnv,
  instanceEnvironment: NodeJS.ProcessEnv,
  excluded?: typeof PROVIDER_CREDENTIAL_ENV[number],
): void {
  for (const key of Object.keys(env)) {
    if (PROVIDER_CREDENTIAL_ENV.some((name) => name === key.toUpperCase())) delete env[key];
  }
  for (const [key, value] of Object.entries(instanceEnvironment)) {
    if (PROVIDER_CREDENTIAL_ENV.some((name) => name !== excluded && name === key.toUpperCase())) env[key] = value;
  }
}

/** Provider keys OpenCode reads from its environment, as it does in a
 * terminal: with ANTHROPIC_API_KEY set, `opencode` lists Anthropic's models.
 * Keys Sagax saves for another engine (xAI, Mistral, the workspace
 * Anthropic key) are workspace credentials under other names and never
 * ride along. */
export const OPENCODE_PROVIDER_ENV = [
  "CLINE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "KIMI_API_KEY",
  "MOONSHOT_API_KEY",
  "MINIMAX_API_KEY",
  "GROQ_API_KEY",
  "DEEPSEEK_API_KEY",
] as const;
