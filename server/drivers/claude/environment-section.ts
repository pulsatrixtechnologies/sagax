// Where the Claude CLI puts its environment section (the working folder,
// platform, date, git status). Each conversation of a bot works in its own
// folder (task-workspaces/<bot>/<thread>), so a CLI that writes that section
// into the system prompt, ahead of the prompt Sagax appends, gives every
// conversation a system prompt of its own: a new conversation cannot read
// another one's cached prefix and writes the whole prompt again
// [D-20261210-015]. Measured against the published builds with a local
// recording endpoint: up to 2.1.267 the folder sits near the start of the
// system prompt; from 2.1.268 the CLI sends it after the system prompt by
// itself, for every model tried. On the older builds the CLI's own
// --exclude-dynamic-system-prompt-sections (first in 2.1.98, absent from
// 2.1.97) moves the section into the first user message. The working folder
// itself does not change: each conversation still runs in its own folder.
import { versionAtLeast } from "../acp/core.ts";
import type { ClaudeCliVersion } from "./config.ts";

export const CLAUDE_ENVIRONMENT_OUT_FLAG = "--exclude-dynamic-system-prompt-sections";
/** The first CLI that accepts the flag. */
export const CLAUDE_ENVIRONMENT_OUT_FLOOR: ClaudeCliVersion = [2, 1, 98];
/** The first CLI that keeps the section out of the system prompt by itself:
 * there the flag would only drop two lines of the CLI's own guidance. */
export const CLAUDE_ENVIRONMENT_OUT_BY_DEFAULT: ClaudeCliVersion = [2, 1, 268];

/** The flag for a CLI known to write the section into its system prompt and
 * to accept the flag; nothing for an unknown version (an unknown flag is an
 * argument error that would fail every turn). */
export function claudeEnvironmentOutArgs(version: ClaudeCliVersion | null): string[] {
  if (version === null || !versionAtLeast(version, CLAUDE_ENVIRONMENT_OUT_FLOOR)) return [];
  return versionAtLeast(version, CLAUDE_ENVIRONMENT_OUT_BY_DEFAULT) ? [] : [CLAUDE_ENVIRONMENT_OUT_FLAG];
}
