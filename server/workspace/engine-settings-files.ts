/** The files an engine loads by itself from a bot's folder: its settings, the list of its tool servers, its skills. What
 * they name runs in every later turn, so a confined turn (server/index-leaves/botmailConfined.ts) writes none of them,
 * a card or not [D-20261222-025]. An ordinary turn asks as before. */
import { realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { workspaceDir } from "./workspace.ts";

const FOLDERS = new Set([
  ".claude", ".codex", ".agents", ".grok", ".gemini", ".cursor", ".opencode", ".qwen", ".kimi", ".vibe", ".pi", ".factory", ".cline", ".clinerules", ".kiro", ".github", ".copilot",
  ".hermes", ".qoder", ".devin", ".commandcode", ".antigravity", ".agent", ".dsh", ".mmx", ".continue",
]);
const FILES = new Set([".mcp.json", ".claude.json", "opencode.json", "opencode.jsonc", "skill.md"]);
/** The folder of a bot where its skills are kept. */
const SKILLS = "skills";

export const ENGINE_SETTINGS_REFUSED = "This turn comes from an email or a phone message: it cannot write an engine's settings files (its settings, its list of tool servers, its skills), and no card can allow it. Do not try another way; the person can make this change, or ask you for it in a message of their own.";

/** The real place of a path whose end may not exist yet. */
function real(path: string): string {
  try { return realpathSync(path); } catch { /* not there yet */ }
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
}

/** `path` is absolute, or relative to the bot's folder. A case the disk may not tell apart is not told apart here. */
export function isEngineSettingsFile(path: string, botId: string): boolean {
  const root = workspaceDir(botId);
  const asked = resolve(root, path);
  return [[asked, root], [real(asked), real(root)]].some(([file, folder]) => {
    const parts = file!.toLowerCase().split(/[\\/]/);
    if (FILES.has(parts.at(-1)!) || parts.some((part) => FOLDERS.has(part))) return true;
    const inside = relative(folder!, file!).toLowerCase().split(sep);
    return inside[0] === SKILLS;
  });
}

const READS = /^(?:read|glob|grep|ls|search|fetch|view|think|notebookread)$/i;
const WRITES = /(?:^|_)(?:write|edit|create|append|replace|move|rename|copy|delete|remove|upload|patch|save)(?:_|$)/i;
const PATH_FIELDS = ["path", "file_path", "notebook_path", "destination", "dest", "to", "target", "new_path"];

/** Whether what an engine asks for would write one of them: a file tool, a tool server's own, or a command that names one. */
export function writesEngineSettings(event: { tool?: string; mcpTool?: string; paths?: readonly string[]; input?: unknown; command?: { command?: string } }, botId: string, readsOnly: (command: string) => boolean): boolean {
  const tool = event.mcpTool ?? event.tool ?? "";
  const bare = tool.split("__").at(-1)!;
  let input: Record<string, unknown> = {};
  try { const parsed: unknown = typeof event.input === "string" ? JSON.parse(event.input) : event.input; if (parsed && typeof parsed === "object") input = parsed as Record<string, unknown>; } catch { /* not arguments */ }
  const command = event.command?.command ?? (typeof input.command === "string" ? input.command : undefined);
  if (command) return !readsOnly(command) && command.split(/[\s"'`=<>|;&(),]+/).some((word) => word && isEngineSettingsFile(word, botId));
  if (READS.test(bare)) return false;
  const named = event.paths?.length ? event.paths : WRITES.test(bare) ? PATH_FIELDS.map((field) => input[field]).filter((value): value is string => typeof value === "string" && value !== "") : [];
  return named.some((path) => isEngineSettingsFile(path, botId));
}
