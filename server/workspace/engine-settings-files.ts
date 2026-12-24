/** The files an engine reads to know what to start: its settings, the list of its tool servers, its skills, its plugins.
 * What they name runs in every later turn, so a request of a confined turn (server/index-leaves/botmailConfined.ts) that
 * plainly names one is refused at once, with no card, whatever was always allowed [D-20261222-025]: engine-settings-reach.ts
 * reads the request against this list. An ordinary turn asks as before, and nothing here looks at the files themselves. */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { DATA_DIR } from "../config.ts";
import { workspaceDir } from "./workspace.ts";

const ENGINES = [
  "claude", "codex", "agents", "grok", "gemini", "cursor", "opencode", "qwen", "kimi", "vibe", "pi", "factory", "cline", "clinerules", "kiro", "github", "copilot",
  "hermes", "qoder", "devin", "commandcode", "antigravity", "agent", "dsh", "mmx", "continue", "muse", "amp", "goose", "crush", "kilocode", "augment", "deepseek",
];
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
