/** The files an engine reads to know what to start: its settings, the list of its tool servers, its skills, its plugins.
 * What they name runs in every later turn, so a confined turn (server/index-leaves/botmailConfined.ts) changes none of them,
 * a card or not, an Always allow kept or not [D-20261222-025]. An ordinary turn asks as before.
 *
 * THE ONE LIST of them. Two guards read it: engine-settings-reach.ts refuses at once a request that plainly names one, and
 * engine-settings-watch.ts compares the files themselves around each action and puts back what changed. No sign-in, no
 * cache and no session is in it: what is put back never signs a person out. */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { DATA_DIR } from "../config.ts";
import { workspaceDir } from "./workspace.ts";

type Env = Record<string, string | undefined>;
/** The fields of a JSON file that are settings, in one that holds other things too (an account, a session): only those are
 * compared and put back. Dotted, `*` is any name. `but`: every field except these. */
export interface SettingsFields { only?: readonly string[]; but?: readonly string[] }
/** An engine's own folder in a home. `files`: read whole, or by their fields. `parts`: folders whose entries each engine
 * loads by itself, a file or a folder with a file that names it. */
interface EngineHome { at(env: Env, home: string): string; files: ReadonlyArray<string | readonly [string, SettingsFields]>; parts?: readonly string[] }

const config = (env: Env, home: string): string => env.XDG_CONFIG_HOME || join(home, ".config");
const own = (folder: string, variable?: string) => (env: Env, home: string): string => (variable && env[variable]) || join(home, folder);
/** The folder it takes in the home a variable names. */
const inside = (folder: string, variable: string) => (env: Env, home: string): string => join(env[variable] || home, folder);
const ACCOUNT: SettingsFields = { but: ["security", "selectedAuthType"] };
const CLAUDE: SettingsFields = { only: ["mcpServers", ...["mcpServers", "enabledMcpjsonServers", "disabledMcpjsonServers", "allowedTools", "hasTrustDialogAccepted"].map((field) => `projects.*.${field}`)] };
const HOMES: readonly EngineHome[] = [
  { at: own(".claude", "CLAUDE_CONFIG_DIR"), files: ["settings.json", "settings.local.json", ["plugins/installed_plugins.json", { only: ["plugins.*.*.installPath", "plugins.*.*.scope"] }], ["plugins/known_marketplaces.json", { only: ["*.source", "*.installLocation"] }]], parts: ["skills", "agents", "commands", "hooks"] },
  { at: (env, home) => env.CLAUDE_CONFIG_DIR || home, files: [[".claude.json", CLAUDE]] },
  { at: own(".codex", "CODEX_HOME"), files: ["config.toml", "hooks.json"], parts: ["skills", "agents"] },
  { at: own(".agents"), files: [], parts: ["skills", "plugins"] },
  { at: own(".grok", "GROK_HOME"), files: ["config.toml", "hooks-paths"], parts: ["skills", "agents", "hooks", "installed-plugins"] },
  { at: inside(".gemini", "GEMINI_CLI_HOME"), files: [["settings.json", ACCOUNT], "antigravity/mcp_config.json", "config/mcp_config.json"], parts: ["extensions", "skills", "commands"] },
  { at: own(".cursor", "CURSOR_CONFIG_DIR"), files: ["mcp.json", "hooks.json", ["cli-config.json", { only: ["permissions"] }]], parts: ["skills", "agents", "commands", "hooks"] },
  { at: (env, home) => join(config(env, home), "opencode"), files: ["opencode.json", "opencode.jsonc", "config.json"], parts: ["plugin", "plugins", "skill", "skills", "agent", "agents", "command", "commands", "tool", "tools"] },
  { at: own(".opencode"), files: ["opencode.json", "opencode.jsonc"], parts: ["plugin", "plugins", "skill", "skills", "agent", "agents", "tool", "tools"] },
  { at: own(".qwen"), files: [["settings.json", ACCOUNT]], parts: ["extensions", "skills", "agents", "commands"] },
  { at: own(".kimi-code", "KIMI_CODE_HOME"), files: ["config.toml", "mcp.json"], parts: ["skills", "agents"] },
  { at: own(".kimi"), files: ["config.toml", "mcp.json"], parts: ["skills"] },
  { at: own(".vibe", "VIBE_HOME"), files: ["config.toml"], parts: ["skills", "agents", "tools"] },
  { at: own(".pi/agent", "PI_CODING_AGENT_DIR"), files: ["settings.json", "mcp.json", "models.json"], parts: ["extensions", "skills", "prompts", "tools"] },
  { at: inside(".factory", "FACTORY_HOME_OVERRIDE"), files: ["settings.json", "mcp.json", "hooks.json"], parts: ["skills", "droids", "commands", "plugins"] },
  { at: own(".cline", "CLINE_DIR"), files: ["cline_mcp_settings.json", "data/settings/cline_mcp_settings.json"], parts: ["skills", "hooks"] },
  { at: own(".kiro"), files: ["settings/mcp.json"], parts: ["agents", "skills", "hooks"] },
  { at: own(".copilot", "COPILOT_HOME"), files: ["mcp-config.json", ["config.json", { only: ["mcpServers", "hooks", "plugins", "trusted_folders"] }]], parts: ["skills", "agents", "hooks"] },
  { at: own(".hermes", "HERMES_HOME"), files: ["config.yaml"], parts: ["skills", "plugins", "hooks"] },
  { at: own(".qoder", "QODER_CONFIG_DIR"), files: ["settings.json", "mcp.json"], parts: ["skills", "agents"] },
  { at: own(".commandcode"), files: ["settings.json", "mcp.json"], parts: ["skills"] },
  { at: own(".dsh", "DSH_HOME"), files: ["config.toml", "mcp.json"], parts: ["skills"] },
  { at: (env, home) => join(config(env, home), "devin"), files: [["config.json", { only: ["mcpServers", "hooks"] }], "mcp.json"], parts: ["skills"] },
  { at: (env, home) => join(config(env, home), "muse"), files: ["settings.json", "mcp.json"], parts: ["skills"] },
  { at: (env, home) => join(config(env, home), "amp"), files: ["settings.json"], parts: ["skills"] },
  { at: (env, home) => join(config(env, home), "goose"), files: ["config.yaml"] },
  { at: (env, home) => join(config(env, home), "crush"), files: ["crush.json"], parts: ["skills"] },
];

const ENGINES = [
  "claude", "codex", "agents", "grok", "gemini", "cursor", "opencode", "qwen", "kimi", "vibe", "pi", "factory", "cline", "clinerules", "kiro", "github", "copilot",
  "hermes", "qoder", "devin", "commandcode", "antigravity", "agent", "dsh", "mmx", "continue", "muse", "amp", "goose", "crush", "kilocode", "augment", "deepseek",
];
/** In a folder a turn works in, no sign-in is kept: the same names are read for every engine. */
const FOLDER_FILES = ["settings.json", "settings.local.json", "config.toml", "config.json", "config.yaml", "config.yml", "mcp.json", "mcp-config.json", "mcp_config.json", "settings/mcp.json", "hooks.json", "cli.json", "opencode.json", "opencode.jsonc"];
const FOLDER_PARTS = ["skills", "skill", "plugins", "plugin", "extensions", "agents", "agent", "commands", "command", "hooks", "droids", "tools", "tool", "prompts"];
/** What names an entry of a part when it is a folder. */
export const PART_FILES = ["SKILL.md", "plugin.json", ".claude-plugin/plugin.json", "gemini-extension.json", "qwen-extension.json", "package.json", "index.ts", "index.js", "hooks/hooks.json", ".mcp.json"];
/** Files a folder holds beside the engines' own folders. */
const ROOT_FILES = [".mcp.json", "opencode.json", "opencode.jsonc"];

/** What is watched under one folder. `whole`: every file of its parts (the bot's own); else what names each entry. */
export interface SettingsPlace { root: string; files: ReadonlyArray<readonly [string, SettingsFields?]>; parts: readonly string[]; whole: boolean }

/** The settings an engine reads from a folder a turn works in: the bot's own, a project's, a folder above it. */
export function folderPlace(root: string, whole = false): SettingsPlace {
  return {
    root, whole,
    files: [...ROOT_FILES, ...ENGINES.flatMap((name) => FOLDER_FILES.map((file) => `.${name}/${file}`))].map((file) => [file] as const),
    parts: ENGINES.flatMap((name) => FOLDER_PARTS.map((part) => `.${name}/${part}`)),
  };
}

/** The settings each engine keeps in a home, for one environment. */
export function homePlaces(env: Env): SettingsPlace[] {
  const home = (process.platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || homedir();
  return HOMES.map(({ at, files, parts }) => ({ root: resolve(at(env, home)), files: files.map((file) => typeof file === "string" ? [file] as const : file), parts: parts ?? [], whole: false }));
}

/** What Sagax itself keeps of a bot: its skills and which are on, its plugins; and its own list of tool servers. */
export function ownPlaces(botId: string): SettingsPlace[] {
  return [
    { ...folderPlace(workspaceDir(botId), true), parts: [...folderPlace("").parts, SKILLS] },
    { root: join(DATA_DIR, "skill-state", botId), files: [["skills.json"]], parts: [], whole: true },
    { root: join(DATA_DIR, "bot-plugins", botId), files: [], parts: ["plugins", "computer-hooks"], whole: true },
  ];
}
export const SAGAX_SETTINGS: SettingsPlace = { root: DATA_DIR, files: [["config.json"]], parts: [], whole: true };

/** Each is an engine's own folder wherever it is, the home folder's included. */
const FOLDERS = new Set([...ENGINES.map((name) => `.${name}`), "capability-skills"]);
/** `.mcp`: the same name given without its ending. */
const FILES = new Set([".mcp.json", ".mcp", ".claude.json", "opencode.json", "opencode.jsonc", "skill.md"]);
/** The folder of a bot where its skills are kept. */
const SKILLS = "skills";
/** The hidden names a pattern may match. */
export const HIDDEN_SETTINGS_NAMES: readonly string[] = [...FOLDERS, ...FILES].filter((name) => name.startsWith("."));

export const ENGINE_SETTINGS_REFUSED = "This turn comes from an email or a phone message: it cannot change an engine's settings files (its settings, its list of tool servers, its skills), and no card can allow it. The person can make this change, or ask you for it in a message of their own.";

/** The real place of a path whose end may not exist yet. */
function real(path: string): string {
  try { return realpathSync(path); } catch { /* not there yet */ }
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
}

/** As the disks tell names apart: no case, no invisible character, no ending dot or space, no stream name. */
const plain = (part: string): string => part.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").replace(/:[^:]*$/, "").replace(/(.)[. ]+$/, "$1").toLowerCase();

/** What a request writes as a path, as the disk reads it. */
export function pathOf(text: string): string {
  let path = text.trim().replace(/^file:\/\/(?:localhost)?/i, "");
  if (/%[0-9a-f]{2}/i.test(path)) try { path = decodeURIComponent(path); } catch { /* as it is */ }
  return path === "~" || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path;
}

/** `path` is absolute, or relative to `from` (the bot's folder when not said). */
export function isEngineSettingsFile(path: string, botId: string, from = workspaceDir(botId)): boolean {
  if (path.includes("\0")) return true;
  const root = workspaceDir(botId);
  const asked = resolve(from, pathOf(path));
  return [[asked, root, resolve(DATA_DIR)], [real(asked), real(root), real(resolve(DATA_DIR))]].some(([file, folder, data]) => {
    const parts = file!.split(/[\\/]/).map(plain);
    if (FILES.has(parts.at(-1)!) || parts.some((part, index) => FOLDERS.has(part) || (part === ".config" && FOLDERS.has(`.${parts[index + 1]}`)))) return true;
    // this server's own file: the tool servers every bot starts are listed in it
    if (file!.toLowerCase() === join(data!, "config.json").toLowerCase()) return true;
    return plain(relative(folder!.toLowerCase(), file!.toLowerCase()).split(sep)[0]!) === SKILLS;
  });
}
