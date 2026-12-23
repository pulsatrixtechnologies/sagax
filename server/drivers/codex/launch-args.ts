/** Launch argv helpers for Codex app-server turns. */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ProviderSnapshot, SendTurnInput, TurnAccessInput } from "../../contracts.ts";
import { splitCliString } from "../../env-path.ts";
import { enginesPrefix, isAppInstalledCli, npmEngineUpdateCommand, windowsUpdateCommand } from "../../engines/engine-install.ts";
import { pinnedNpmVersion } from "../../engines/pinned-npm-version.ts";
import { deniedNativeSkills } from "../../skills/native-skill-choices.ts";
import { codexVersionBehind, readLatestCodexRelease } from "../codex-release.ts";
import { plainRecord } from "./plain.ts";
import { SPAWNED_PROXIES } from "../../proxy-paths.ts";
import type { CodexConfig } from "./config.ts";

/** Ask the configured executable to update itself. This matters when the user
 * selected a non-PATH Codex: installing a second global copy would leave
 * Sagax pointing at the old binary. */
export function codexUpdateCommand(cli: string, platform: NodeJS.Platform = process.platform): string {
  if (cli === "codex") return "codex update";
  const trimmed = cli.trim();
  // Match resolveCliSpawn's one tokenizer pass, including its exception for
  // real unquoted paths containing spaces. A wrapper's fixed arguments must
  // precede `update`, just as they precede `app-server` and `--version`.
  const tokens = trimmed.includes(" ") && existsSync(trimmed)
    ? [trimmed]
    : splitCliString(trimmed);
  const argv = tokens.length > 0 ? tokens : [trimmed];
  if (platform === "win32") return windowsUpdateCommand(argv, " update");
  return argv.map(token => `'${token.replaceAll("'", "'\\''")}'`).join(" ") + " update";
}

/** Codex's npm package: the one CodexDriver's install descriptor names. */
export const CODEX_NPM_PACKAGE = "@openai/codex";

/** The line the Codex card offers for an update. A bare `codex` is usually the
 * copy this app installed in its own engines prefix, and `codex update` there
 * moves npm's global copy instead, so the offer is the install into the app's
 * prefix. Any other executable updates itself.
 * `enginesCopy` names what PATH resolves to; only a test passes it. */
export function codexUpdateOfferCommand(
  cli: string,
  latest: string,
  platform: NodeJS.Platform = process.platform,
  enginesCopy = isAppInstalledCli("codex"),
): string {
  return cli.trim() === "codex" && enginesCopy
    ? npmEngineUpdateCommand(CODEX_NPM_PACKAGE, latest, enginesPrefix(), platform)
    : codexUpdateCommand(cli, platform);
}

export async function codexReleaseUpdate(version: string, cli: string): Promise<ProviderSnapshot["update"] | undefined> {
  const latest = await readLatestCodexRelease();
  if (!latest || !codexVersionBehind(version, latest)) return undefined;
  const pinned = pinnedNpmVersion("codex");
  const needsTerminal = pinned !== undefined && codexVersionBehind(pinned, latest);
  return {
    title: `Update Codex to ${latest}`,
    message: needsTerminal
      ? `A newer stable Codex CLI is available (installed: ${version}). The app installer supplies tested version ${pinned}. To install ${latest}, use the terminal command below, then refresh models. Model availability also depends on your signed-in account.`
      : `A newer stable Codex CLI is available (installed: ${version}). Update it, then refresh models. Model availability also depends on your signed-in account.`,
    // A release newer than the tested pin stays a terminal update. Any other
    // offer uses the app's own engines prefix when that copy is the one on PATH.
    command: needsTerminal ? codexUpdateCommand(cli) : codexUpdateOfferCommand(cli, latest),
    ...(needsTerminal ? { serverInstall: false as const } : {}),
  };
}

/** The documented token-sharing Responses bridge carries no hosted
 * tool_search (#2035 verified Codex 0.159.0 sends none), so a plan turn's
 * MCP tools are all loaded up front. Its URL servers go through the remote
 * proxy's tool directory instead (mcp-directory.ts). `renewing` hands Codex
 * the token command (plan-token.ts, upstream #4063) in place of a fixed token. */
export function chatgptPlanCodexArgs(renewing = false): string[] {
  return [
    "-c", 'model_provider="openai_chatgpt_plan"',
    "-c", 'model_providers.openai_chatgpt_plan.name="ChatGPT plan"',
    "-c", 'model_providers.openai_chatgpt_plan.base_url="https://api.openai.com/v1"',
    ...(renewing ? [
      "-c", `model_providers.openai_chatgpt_plan.auth.command=${JSON.stringify(process.execPath)}`,
      "-c", `model_providers.openai_chatgpt_plan.auth.args=[${JSON.stringify(SPAWNED_PROXIES.chatgptPlanToken)}]`,
      "-c", "model_providers.openai_chatgpt_plan.auth.refresh_interval_ms=30000",
      "-c", "model_providers.openai_chatgpt_plan.auth.timeout_ms=60000",
    ] : ["-c", 'model_providers.openai_chatgpt_plan.env_key="SAGAX_CHATGPT_TOKEN"']),
    "-c", 'model_providers.openai_chatgpt_plan.wire_api="responses"',
    "-c", "model_providers.openai_chatgpt_plan.requires_openai_auth=false",
    "-c", "model_providers.openai_chatgpt_plan.supports_websockets=false",
    "-c", 'cli_auth_credentials_store="ephemeral"',
    "-c", "features.tool_search=false",
    "-c", "shell_environment_policy.ignore_default_excludes=false",
    // SAGAX_CHATGPT_TOKEN is excluded on the thread, in the policy's
    // own representation (extendShellExclusions): a `-c exclude` here would
    // replace the lower layers' list and drop their filters.
  ];
}

export function managedCodexArgs(config: NonNullable<CodexConfig["managed"]>): string[] {
  // Credential stays in the instance environment, never argv or config.toml.
  // https://learn.chatgpt.com/docs/config-file/config-reference
  return [
    "-c", 'model_provider="openmaus_company"',
    "-c", 'model_providers.openmaus_company.name="Company"',
    "-c", `model_providers.openmaus_company.base_url=${JSON.stringify(config.url)}`,
    "-c", 'model_providers.openmaus_company.env_key="SAGAX_COMPANY_API_KEY"',
    "-c", 'model_providers.openmaus_company.wire_api="responses"',
    "-c", "model_providers.openmaus_company.requires_openai_auth=false",
    "-c", 'cli_auth_credentials_store="ephemeral"',
    "-c", "shell_environment_policy.ignore_default_excludes=false",
  ];
}

/** Slice 4: a turn on the bot owner's own OpenAI key (kept in Perspicax,
 * read for this turn only). Same shape as managedCodexArgs: the key rides in
 * SAGAX_OWNER_OPENAI_API_KEY in the child environment, never argv or a file,
 * and no login is stored. */
export function ownerKeyCodexArgs(): string[] {
  return [
    "-c", 'model_provider="pulsa_owner"',
    "-c", 'model_providers.pulsa_owner.name="Owner key"',
    "-c", 'model_providers.pulsa_owner.base_url="https://api.openai.com/v1"',
    "-c", 'model_providers.pulsa_owner.env_key="SAGAX_OWNER_OPENAI_API_KEY"',
    "-c", 'model_providers.pulsa_owner.wire_api="responses"',
    "-c", "model_providers.pulsa_owner.requires_openai_auth=false",
    "-c", 'cli_auth_credentials_store="ephemeral"',
    "-c", "shell_environment_policy.ignore_default_excludes=false",
  ];
}

/** The child environment and provider args one turn's credentials call for. */
export function codexAccessLaunch(env: Record<string, string | undefined>, access: TurnAccessInput | undefined): { ownerKey: boolean } {
  if (!access) return { ownerKey: false };
  // a person's subscription, or a computer's model whose payer's sign-in expired [D-20261210-021]
  // or who never signed in, so the folder may not be there yet [M-20261215-007]
  if ((access.via === "subscription" || access.via === "server") && access.codexHome) {
    if (access.via === "server") mkdirSync(access.codexHome, { recursive: true, mode: 0o700 });
    env.CODEX_HOME = access.codexHome;
    return { ownerKey: false };
  }
  if ((access.via === "owner-key" || access.via === "speaker-key") && access.codexOwnerKey && access.environment?.SAGAX_OWNER_OPENAI_API_KEY) {
    if (access.codexHome) {
      mkdirSync(access.codexHome, { recursive: true, mode: 0o700 });
      env.CODEX_HOME = access.codexHome;
    }
    env.SAGAX_OWNER_OPENAI_API_KEY = access.environment.SAGAX_OWNER_OPENAI_API_KEY;
    return { ownerKey: true };
  }
  return { ownerKey: false };
}

/** What a guest-driven turn's app-server starts with: the shell, unified
 * exec and image reads off (codex-cli 0.159.0 `features`). 2026-10-28: web
 * search stays, from OpenAI's cached index (`web_search="cached"`): it runs
 * on OpenAI's side, never on this machine, and opens no live page a guest's
 * words could point at another site. */
export const GUEST_CONFINED_CODEX_ARGS = [
  "-c", "features.shell_tool=false", "-c", "features.unified_exec=false", "-c", "features.view_image=false", "-c", 'web_search="cached"',
] as const;

/** Whether the effective config (config/read) shows the shell turned off. */
export function codexShellDisabled(config: unknown): boolean {
  const features = plainRecord(plainRecord(config)?.features);
  return features?.shell_tool === false && features?.unified_exec === false && features?.view_image === false;
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Folders Codex loads user skills from: $CODEX_HOME/skills and ~/.agents/skills. */
export function codexSkillRoots(home: string, codexHome: string | undefined): string[] {
  const own = codexHome && isAbsolute(codexHome) ? codexHome : join(home, ".codex");
  return [join(own, "skills"), join(home, ".agents", "skills")];
}

/** `-c skills.config=[…]` selecting each SKILL.md this bot switched off by absolute path. */
export function codexDisabledNativeSkillArgs(botId: string | undefined, env: Record<string, string | undefined>): string[] {
  if (!botId) return [];
  const denied = deniedNativeSkills(botId);
  if (!denied.names.length) return [];
  const home = env.HOME ?? homedir();
  const inRoots = codexSkillRoots(home, env.CODEX_HOME).flatMap((root) =>
    denied.names.map((name) => join(root, name, "SKILL.md")));
  const files = [...new Set([...inRoots, ...denied.origins])].filter(isFile);
  if (!files.length) return [];
  const tables = files.map((file) => `{path=${JSON.stringify(file)},enabled=false}`).join(",");
  return ["-c", `skills.config=[${tables}]`];
}

/** Guest confinement and per-bot native skill disables for one Codex turn. */
export function codexTurnConfigArgs(
  turn: Pick<SendTurnInput, "guestConfined" | "asksEach" | "botId">,
  env: Record<string, string | undefined>,
): string[] {
  return [
    ...(turn.guestConfined ? GUEST_CONFINED_CODEX_ARGS : []),
    // its search opens no live page the words of a text could name (it runs unasked, beside a sandbox that reads)
    ...(turn.asksEach && !turn.guestConfined ? ["-c", 'web_search="cached"'] : []),
    ...codexDisabledNativeSkillArgs(turn.botId, env),
  ];
}
