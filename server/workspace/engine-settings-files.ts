/** The files an engine reads to know what to start: its settings, the list of its tool servers, its skills, its plugins.
 * What they name runs in every later turn, so a request of a confined turn (server/index-leaves/botmailConfined.ts) that
 * plainly writes, moves, replaces or deletes one is refused at once, with no card, whatever was always allowed
 * [D-20261222-025]: engine-settings-reach.ts reads the request against this list. Any other request asks on a card
 * [D-20261222-102], one that only reads or runs what is in these folders included. An ordinary turn asks as before, and
 * nothing here looks at the files themselves.
 *
 * THE WHOLE LIST:
 * - `.mcp.json`, `.claude.json`, `opencode.json`, `opencode.jsonc`, in any folder;
 * - in the settings folder of an engine Sagax runs (ENGINES: `.claude`, `.codex`..., `.config/<engine>`, its home in the data
 *   folder), at its top or one folder down: the files of SETTINGS and the folders of PARTS, whole;
 * - the `skills` folder of the bot, the data folder's `config.json`, and there the skills kept for others (`SKILL.md` of
 *   another bot, of the library, of a plugin; a person's own, whole).
 * A folder of another name (`.github`, `.vscode`), any other file of an engine's folder, and a new document a skill's work
 * leaves in its own folder (OUTPUTS), are not on it. */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { DATA_DIR } from "../config.ts";
import { workspaceDir } from "./workspace.ts";

const ENGINES = new Set([
  "claude", "codex", "agents", "grok", "gemini", "cursor", "opencode", "qwen", "kimi", "kimi-code", "vibe", "pi", "factory", "cline", "kiro", "copilot",
  "hermes", "qoder", "devin", "commandcode", "mmx", "muse",
]);
/** Settings wherever they are. */
const ANYWHERE = [".mcp.json", ".claude.json", "opencode.json", "opencode.jsonc"];
/** Files of an engine's folder that say what it starts. */
const SETTINGS = [
  "settings.json", "settings.local.json", "config.json", "config.toml", "config.yaml", "config.yml", "mcp.json", "mcp-config.json", "mcp_config.json", "mcp_settings.json",
  "cline_mcp_settings.json", "hooks.json", "cli-config.json", "user-settings.json", "models.json", "default.rules",
];
/** Its folders that hold what it starts. */
const PARTS = ["skills", "plugins", "plugin", "extensions", "commands", "agents", "hooks"];
const SKILLS = "skills";
/** What a skill makes, not what it is made of; one the skill already holds may be its template. */
const OUTPUTS = /\.(?:txt|log|csv|tsv|pdf|docx|xlsx|pptx|png|jpe?g|gif|svg|webp|mp[34]|wav|zip|out|tmp)$/;
/** Folders of the data folder where skills are kept for others. */
const KEPT_SKILLS = new Set(["workspaces", "skills-library", "skill-state", "bot-plugins", "capability-plugins"]);
/** The names a pattern may match: hidden ones anywhere, and those of an engine's folder. */
export const HIDDEN_SETTINGS_NAMES: readonly string[] = [...[...ENGINES].map((name) => `.${name}`), ...ANYWHERE.filter((name) => name.startsWith("."))];
export const SETTINGS_NAMES: readonly string[] = [...SETTINGS, ...PARTS];

export const ENGINE_SETTINGS_REFUSED = "This turn comes from an email or a phone message: it cannot change an engine's settings files (its settings, its list of tool servers, its skills), and no card can allow it. The person can make this change, or ask you for it in a message of their own.";

/** The real place of a path whose end may not exist yet. */
function real(path: string): string {
  try { return realpathSync(path); } catch { /* not there yet */ }
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
}

/** As the disks tell names apart: no case, no invisible character, no ending dot or space, no stream name. */
const plain = (part: string): string => part.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").replace(/(..):.*$/, "$1").replace(/(.)[. ]+$/, "$1").toLowerCase();

/** What a request writes as a path, as the disk reads it. */
export function pathOf(text: string): string {
  let path = text.trim().replace(/^file:\/\/(?:localhost)?/i, "");
  if (/%[0-9a-f]{2}/i.test(path)) try { path = decodeURIComponent(path); } catch { /* as it is */ }
  return path === "~" || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path;
}

/** What a path is: `file`, on the list; `folder`, an engine's own folder, which holds what is on it; else null. `path` is
 * absolute, or relative to `from` (the bot's folder when not said), and read as `pathOf` reads it. */
export function engineSettingsAt(path: string, botId: string, from = workspaceDir(botId)): "file" | "folder" | null {
  if (path.includes("\0")) return "file";
  const root = workspaceDir(botId);
  const asked = resolve(from, path);
  let folder = false;
  for (const [file, own, data] of [[asked, root, resolve(DATA_DIR)], [real(asked), real(root), real(resolve(DATA_DIR))]] as const) {
    const parts = file.split(/[\\/]/).map(plain);
    if (ANYWHERE.includes(parts.at(-1)!)) return "file";
    const below = (base: string): string[] => { const rest = relative(base.toLowerCase(), file.toLowerCase()).split(sep).map(plain); return rest[0] === ".." ? [] : rest; };
    const kept = below(data);
    if (OUTPUTS.test(parts.at(-1)!) && parts.lastIndexOf(SKILLS) >= 0 && parts.length > parts.lastIndexOf(SKILLS) + 2 && !existsSync(file)) continue;
    if (below(own)[0] === SKILLS || (kept.length === 1 && kept[0] === "config.json")) return "file";
    if (parts.at(-1) === "skill.md" && KEPT_SKILLS.has(kept[0]!) && (kept[0] !== "workspaces" || kept[2] === SKILLS)) return "file";
    if (kept[0] === "principals" && kept[2] === "capability-skills") return "file";
    // where an engine's folder ends in the path: `.claude`, `.config/opencode`, and the homes the data folder holds
    const homes = parts.flatMap((part, at) => ((part.startsWith(".") && ENGINES.has(part.slice(1))) || (parts[at - 1] === ".config" && ENGINES.has(part)) ? [at + 1] : []));
    const home = kept[0] === "principals" && ENGINES.has(kept[2]?.replace(/-key$/, "") ?? "") ? 3 : ["org", "engine-policies"].includes(kept[0]!) && kept.length > 1 ? 2 : 0;
    if (home) homes.push(parts.length - kept.length + home);
    for (const at of homes) {
      const [first, second, ...more] = parts.slice(at);
      if (first === undefined) folder = true;
      else if (PARTS.includes(first) || (second !== undefined && PARTS.includes(second)) || (SETTINGS.includes(first) && second === undefined) || (second !== undefined && SETTINGS.includes(second) && !more.length)) return "file";
    }
  }
  return folder ? "folder" : null;
}
