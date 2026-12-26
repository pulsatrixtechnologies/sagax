/** The files the bot's own engine reads, on this machine, to know what to start: its settings, the list of its tool servers,
 * its skills, its plugins. What they name runs in every later turn, so a request of a turn that comes from an EMAIL and
 * plainly writes, moves, replaces or deletes one is refused at once, with no card [D-20261222-025]: engine-settings-reach.ts
 * reads the request against this list. Asked by a text, it is a card as anything else [D-20261222-102]. So is, by email,
 * any other request: one that only reads or runs what is in these folders, a file that has the same name in another
 * project, in another bot's folder or in another system. An ordinary turn asks as before, and nothing here looks at the
 * files themselves: the answer is the same whether they are there or not, so an "always" given once goes on answering.
 *
 * THE WHOLE LIST, by place:
 * - where the engine starts (the bot's folder, the folder this conversation works in, the person's home): `.mcp.json`,
 *   `.claude.json`, `opencode.json`, `opencode.jsonc`, and the folder of an engine Sagax runs (ENGINES: `.claude`,
 *   `.codex`..., `.config/<engine>`);
 * - in that folder, and in the homes Sagax gives these engines in its data folder, at the top or one folder down: the files
 *   of SETTINGS and what the folders of PARTS hold;
 * - what the bot's own `skills` folder holds, and the person's own skills in the data folder;
 * - the data folder's `config.json`, which keeps the list of tool servers.
 * What a skill's work leaves in its own folder (OUTPUTS) is not on it. */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { DATA_DIR } from "../config.ts";
import { TASK_WORKSPACES_DIR, workspaceDir } from "./workspace.ts";

const ENGINES = new Set([
  "claude", "codex", "agents", "grok", "gemini", "cursor", "opencode", "qwen", "kimi", "kimi-code", "vibe", "pi", "factory", "cline", "kiro", "copilot",
  "hermes", "qoder", "devin", "commandcode", "mmx", "muse",
]);
/** Settings where the engine starts. */
const AT_START = [".mcp.json", ".claude.json", "opencode.json", "opencode.jsonc"];
/** Files of an engine's folder that say what it starts. */
const SETTINGS = [
  "settings.json", "settings.local.json", "config.json", "config.toml", "config.yaml", "config.yml", "mcp.json", "mcp-config.json", "mcp_config.json", "mcp_settings.json",
  "cline_mcp_settings.json", "hooks.json", "cli-config.json", "user-settings.json", "models.json", "default.rules",
];
/** Its folders that hold what it starts. */
const PARTS = ["skills", "plugins", "plugin", "extensions", "commands", "agents", "hooks"];
const SKILLS = "skills";
/** What a skill makes, not what it is made of. */
const OUTPUTS = /[.](txt|log|csv|tsv|pdf|docx|xlsx|pptx|png|jpe?g|gif|svg|webp|mp[34]|wav|zip|out|tmp)$/;
// The same names and output suffixes feed the macOS profile and the request reader.
export const ENGINE_SETTINGS = { ENGINES, AT_START, SETTINGS, PARTS, OUTPUTS };
/** The names a pattern may match: hidden ones anywhere, and those of an engine's folder. */
export const HIDDEN_SETTINGS_NAMES: readonly string[] = [...[...ENGINES].map((name) => `.${name}`), ...AT_START.filter((name) => name.startsWith("."))];
export const SETTINGS_NAMES: readonly string[] = [...SETTINGS, ...PARTS];

export const ENGINE_SETTINGS_REFUSED = "This turn comes from an email: it cannot change the settings files of its engine (its settings, its list of tool servers, its skills), and no card can allow it. The person can make this change, or ask you for it in a message of their own.";

/** The real place of a path whose end may not exist yet. */
export function realSettingsPath(path: string): string {
  try { return realpathSync(path); } catch { /* not there yet */ }
  const parent = dirname(path);
  return parent === path ? path : join(realSettingsPath(parent), basename(path));
}

/** As the disks tell names apart: no case, no invisible character, no ending dot or space, no stream name. */
const plain = (part: string): string => part.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").replace(/(..):.*$/, "$1").replace(/(.)[. ]+$/, "$1").toLowerCase();

/** What a request writes as a path, as the disk reads it. */
export function pathOf(text: string): string {
  let path = text.trim().replace(/^file:\/\/(?:localhost)?/i, "");
  if (/%[0-9a-f]{2}/i.test(path)) try { path = decodeURIComponent(path); } catch { /* as it is */ }
  return path === "~" || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path;
}

/** What a path is: `file`, on the list; `folder`, one that holds what is on it (an engine's own, its skills...); else null.
 * `path` is absolute, or relative to `from` (the bot's folder when not said), and read as `pathOf` reads it. `projects`: the
 * folders this conversation works in, when they are not the bot's own. */
export function engineSettingsAt(path: string, botId: string, { from = workspaceDir(botId), projects = [] }: { from?: string; projects?: readonly string[] } = {}): "file" | "folder" | null {
  if (path.includes("\0")) return "file";
  const asked = resolve(from, path);
  let folder = false;
  /** Whether what is left of the path under an engine's folder is on the list. */
  const inEngine = ([first, second, ...more]: string[]): boolean => {
    if (first === undefined) { folder = true; return false; }
    for (const [name, rest] of [[first, second === undefined ? [] : [second, ...more]], [second, more]] as const) {
      if (name === undefined) continue;
      if (!rest.length && (SETTINGS.includes(name) || AT_START.includes(name))) return true;
      if (PARTS.includes(name)) { if (rest.length) return !made(name, rest); folder = true; }
    }
    return false;
  };
  for (const place of [(one: string) => one, realSettingsPath]) {
    const file = place(asked);
    const below = (base: string): string[] | null => {
      const rest = relative(place(resolve(base)).toLowerCase(), file.toLowerCase());
      return rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest) ? null : rest === "" ? [] : rest.split(sep).map(plain);
    };
    const own = below(workspaceDir(botId));
    if (own?.[0] === SKILLS) { if (own.length === 1) folder = true; else if (!made(SKILLS, own.slice(1))) return "file"; }
    const data = below(DATA_DIR) ?? [];
    if (data.length === 1 && data[0] === "config.json") return "file";
    if (data[0] === "principals" && data[2] === "capability-skills" && !made(SKILLS, data.slice(4))) return "file";
    // where an engine starts, then the homes the data folder holds
    for (const rest of [own, below(join(TASK_WORKSPACES_DIR, botId))?.slice(1), below(homedir()), ...projects.map(below)]) {
      if (!rest) continue;
      if (rest.length === 1 && AT_START.includes(rest[0]!)) return "file";
      const at = rest[0]?.startsWith(".") && ENGINES.has(rest[0].slice(1)) ? 1 : rest[0] === ".config" && ENGINES.has(rest[1] ?? "") ? 2 : 0;
      if (at && inEngine(rest.slice(at))) return "file";
    }
    const home = data[0] === "principals" && ENGINES.has(data[2]?.replace(/-key$/, "") ?? "") ? 3 : ["org", "engine-policies"].includes(data[0]!) && data.length > 1 ? 2 : 0;
    if (home && inEngine(data.slice(home))) return "file";
  }
  return folder ? "folder" : null;
}

/** `rest`: what follows a folder of skills. */
const made = (folder: string, rest: readonly string[]): boolean => folder === SKILLS && rest.length > 1 && OUTPUTS.test(rest.at(-1)!);
