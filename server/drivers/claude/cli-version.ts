import type { ProviderSnapshot } from "../../contracts.ts";
import { parseVersionTriple, versionAtLeast } from "../acp/core.ts";
import type { ClaudeCliVersion } from "./config.ts";

/** The Claude CLI version that first accepted each flag the harness passes
 * for context control. An unknown flag is a hard argument error, so passing
 * one to an older CLI would fail every turn rather than degrade; each flag
 * is therefore only passed to a CLI known to accept it.
 *
 * Verified against the published binaries, not the changelog (which never
 * records `--autocompact`): `--strict-mcp-config` is present in 1.0.60 and
 * absent from 1.0.0; `--setting-sources` first appears in 1.0.122 (1.0.120
 * lacks it); `--autocompact` first appears in 2.1.122 (2.1.121 lacks it). */
export const CLAUDE_FLAG_FLOORS = {
  "--strict-mcp-config": [1, 0, 60],
  // Prompt-cache keep-warm pings (claude-keepwarm.ts) only. Not bisected:
  // both are in every 2.1 build checked. A CLI that lacks one rejects the
  // ping as an argument error, which ends the keep-warm window, nothing else.
  "--fork-session": [2, 1, 0],
  "--no-session-persistence": [2, 1, 0],
  "--setting-sources": [1, 0, 122],
  "--name": [2, 1, 76],
  "--autocompact": [2, 1, 122],
  // 2.1.267 is the first CLI that accepts it; below that the recorded prompt
  // simply is not refreshed, which is the pre-existing behaviour.
  "--system-prompt-snapshot": [2, 1, 267],
  // A guest's turn on a Cloud home (GUEST_CLAUDE_TOOLS): 2.1.248 takes
  // --restricted, 2.1.257 honours blockReadsOutsideWorkingDirectories.
  "--restricted": [2, 1, 257],
  // A bot's Claude Code plugins (server/bots/bot-plugins.ts).
  "--plugin-dir": [2, 0, 0],
  // A one-shot helper with no built-in tool (oneShotIsolationArgs). Placed
  // conservatively: an older CLI keeps the plain one-shot it always had.
  "--tools": [2, 1, 0],
  // Claude in Chrome off (2026-10-28): placed conservatively after the
  // integration's 2.0 releases; an older CLI never had it to turn off.
  "--no-chrome": [2, 1, 0],
} as const satisfies Record<string, ClaudeCliVersion>;

/** The newest floor above: a CLI at or past it accepts everything the
 * harness sends. Below it the engine still works, minus the flags the CLI
 * predates, and the Engines page suggests an update. */
export const CLAUDE_CONTEXT_CONTROL_MIN_VERSION: ClaudeCliVersion = CLAUDE_FLAG_FLOORS["--system-prompt-snapshot"];

/** `claude --version` prints "2.1.232 (Claude Code)"; the first dotted triple
 * is the version. Null when nothing parses, e.g. a wrapper that prints its
 * own banner first — see claudeCliSupports for how that is treated. */
export function parseClaudeCliVersion(stdout: string | null | undefined): ClaudeCliVersion | null {
  return parseVersionTriple(stdout ?? "");
}

/** Whether a CLI reporting `version` accepts `flag`. A version that could
 * not be parsed counts as current: every CLI that predates a floor prints a
 * plain "x.y.z (Claude Code)", so an unreadable version is far more likely
 * a newer wrapper than an old build, and withholding the flags from a modern
 * CLI would silently re-open the context leak this file exists to close. */
export function claudeCliSupports(version: ClaudeCliVersion | null, flag: keyof typeof CLAUDE_FLAG_FLOORS): boolean {
  return version === null || versionAtLeast(version, CLAUDE_FLAG_FLOORS[flag]);
}

// First release honoring the per-tool anthropic/alwaysLoad hint.
const TOOL_DEFER_FLOOR: ClaudeCliVersion = [2, 1, 285];

/** The Engines-page notice for a CLI older than the newest floor. The engine
 * keeps working without the flags its CLI predates. */
export function claudeCliUpdate(version: string | null, cli: string): ProviderSnapshot["update"] | undefined {
  const parsed = parseClaudeCliVersion(version);
  if (!parsed || versionAtLeast(parsed, TOOL_DEFER_FLOOR)) return undefined;
  const command = `${cli} update`;
  if (versionAtLeast(parsed, CLAUDE_CONTEXT_CONTROL_MIN_VERSION)) {
    return {
      title: "Update Claude Code for smaller turns",
      message: `Claude Code ${parsed.join(".")} loads rarely used agent tools on every turn. Update to ${TOOL_DEFER_FLOOR.join(".")} or later to load them on demand, then refresh Engines.`,
      command,
    };
  }
  const floor = CLAUDE_CONTEXT_CONTROL_MIN_VERSION.join(".");
  const missing = (Object.keys(CLAUDE_FLAG_FLOORS) as (keyof typeof CLAUDE_FLAG_FLOORS)[])
    .filter((flag) => !claudeCliSupports(parsed, flag));
  const effects = [
    ...(missing.includes("--autocompact") ? ["no compaction window picked by Sagax"] : []),
    ...(missing.includes("--setting-sources") ? ["bots still see this machine's own Claude Code setup"] : []),
    ...(missing.includes("--system-prompt-snapshot") ? ["resumed turns cannot refresh stale system prompts"] : []),
  ];
  return {
    title: "Update Claude Code for context controls",
    message:
      `Claude Code ${parsed.join(".")} predates ${floor}, so bots run without ${missing.join(", ")}: ` +
      `${effects.join("; ")}. Update it, then refresh Engines.`,
    command,
  };
}
