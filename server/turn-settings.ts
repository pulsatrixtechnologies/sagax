/** Settings-derived fields for an engine turn (Claude user MCP / skills). */
import { lstatSync, mkdirSync, readlinkSync, rmdirSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { claudeUserMcpEnabled, mcpCallTimeoutMinutes, type AppConfig } from "./config.ts";
import { correctiveRounds } from "./host/loop-guard.ts";

/** Off unless true: personal Claude Code skills stay opt-in (org-safe like MCP). */
export function claudeUserSkillsEnabled(cfg: AppConfig): boolean {
  return cfg.features?.claudeUserSkills === true;
}

/** A folder whose `.claude/skills` links to the person's own `~/.claude/skills`, for Claude Code's `--add-dir`: each skill
 * loads as it is on disk, scripts and references included, and edits arrive live. Null when there is nothing to link. */
export function claudeUserSkillsDir(dataDir: string, home = homedir()): string | null {
  const source = join(home, ".claude", "skills");
  try {
    if (!statSync(source).isDirectory()) return null;
  } catch {
    return null;
  }
  const root = join(dataDir, "claude-user-skills");
  const link = join(root, ".claude", "skills");
  try {
    if (resolve(readlinkSync(link)) === resolve(source)) return root;
  } catch {}
  try {
    mkdirSync(join(root, ".claude"), { recursive: true, mode: 0o700 });
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
    } catch {}
    symlinkSync(source, link, process.platform === "win32" ? "junction" : "dir");
    return root;
  } catch {
    return null;
  }
}

/** The link and its folders, once the switch is off; only the link itself, never what it points to. */
export function forgetClaudeUserSkillsDir(dataDir: string): void {
  const root = join(dataDir, "claude-user-skills");
  const link = join(root, ".claude", "skills");
  try {
    if (lstatSync(link).isSymbolicLink()) {
      try {
        unlinkSync(link);
      } catch {
        // A Windows junction is removed as a folder.
        rmdirSync(link);
      }
    }
  } catch {}
  for (const folder of [join(root, ".claude"), root]) {
    try {
      rmdirSync(folder);
    } catch {}
  }
}

/**
 * Host Claude/Codex MCP inheritance for a turn: the local operator only
 * (#5599 / M-20261128-152). A member never loads the machine's user MCP.
 */
export function mcpFromUserConfigForSpeaker(input: {
  speakerPrincipalId: string | null | undefined;
  localPrincipalId: string | null | undefined;
  claudeUserMcp: boolean;
  inheritUserConfig?: boolean;
  restrictsMcp: boolean;
}): boolean {
  if (input.restrictsMcp) return false;
  if (!(input.claudeUserMcp || input.inheritUserConfig === true)) return false;
  const local = (input.localPrincipalId ?? "").trim().toLowerCase();
  const speaker = (input.speakerPrincipalId ?? "").trim().toLowerCase();
  return Boolean(local) && speaker === local;
}

/** The fields of an engine turn that come from Settings. */
export function settingsTurnFields(
  cfg: AppConfig,
  dataDir: string,
  restrictsMcp: boolean,
  home = homedir(),
  organization = false,
  /** When set, host MCP rides only for the local operator (#5599). */
  speaker?: { speakerPrincipalId?: string | null; localPrincipalId?: string | null; inheritUserConfig?: boolean },
): {
  mcpFromUserConfig: boolean;
  userSkillsDir?: string;
  mcpCallTimeoutMs: number;
  toolErrorCorrectiveRounds: number;
} {
  const userSkillsDir = claudeUserSkillsEnabled(cfg) ? claudeUserSkillsDir(dataDir, home) : null;
  if (!claudeUserSkillsEnabled(cfg)) forgetClaudeUserSkillsDir(dataDir);
  const claudeUserMcp = claudeUserMcpEnabled(cfg, organization);
  const mcpFromUserConfig = speaker
    ? mcpFromUserConfigForSpeaker({
        speakerPrincipalId: speaker.speakerPrincipalId,
        localPrincipalId: speaker.localPrincipalId,
        claudeUserMcp,
        inheritUserConfig: speaker.inheritUserConfig,
        restrictsMcp,
      })
    : claudeUserMcp && !restrictsMcp;
  return {
    mcpFromUserConfig,
    ...(userSkillsDir ? { userSkillsDir } : {}),
    mcpCallTimeoutMs: mcpCallTimeoutMinutes(cfg) * 60_000,
    toolErrorCorrectiveRounds: correctiveRounds(cfg),
  };
}
