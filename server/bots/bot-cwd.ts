// A bot's working folder — where its shell tools run. Validated here, once,
// so a bad path is refused at PATCH time with a reason the settings panel
// can show, rather than surfacing later as a driver spawn failure.
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

import { safeRemoteDir } from "../../shared/remote-files.ts";
import type { RemoteSessionOs } from "../../shared/remote-session.ts";
import type { ListResult } from "../remote-support/remote-session-files.ts";

/** `cwd` is a folder of this server, null for none. A folder the bot's
 * connected computer answered for is only ever `remoteCwd`, with `cwd` null:
 * a caller that reads `cwd` alone never takes that computer's word for a path
 * of this disk. */
export type CwdValidation = { ok: true; cwd: string | null; remoteCwd?: string } | { ok: false; error: string };

export function validateBotCwd(input: unknown): CwdValidation {
  if (input === null) return { ok: true, cwd: null };
  if (typeof input !== "string") return { ok: false, error: "working folder must be a path" };
  const trimmed = input.trim();
  if (!trimmed) return { ok: true, cwd: null };
  const expanded = trimmed === "~" || trimmed.startsWith("~/") ? homedir() + trimmed.slice(1) : trimmed;
  if (!isAbsolute(expanded)) return { ok: false, error: "working folder must be an absolute path" };
  const cwd = resolve(expanded);
  let stat;
  try {
    stat = statSync(cwd);
  } catch {
    return { ok: false, error: `that folder doesn't exist: ${cwd}` };
  }
  if (!stat.isDirectory()) return { ok: false, error: `that path is not a folder: ${cwd}` };
  return { ok: true, cwd };
}

/** A chat whose pinned folder is gone follows the bot's folder when that
 * folder still exists. A private conversation stays on its pin. A pin that
 * still exists stays put, and so does a pin when the bot's folder is gone. */
export function folderWhenPinIsGone(pinned: string | null | undefined, botCwd: string | null | undefined, privateConversation: boolean): string | undefined {
  if (privateConversation || typeof pinned !== "string" || !pinned || !botCwd || botCwd === pinned) return undefined;
  if (existsSync(pinned) || !existsSync(botCwd)) return undefined;
  return botCwd;
}

/** A bot has one working folder, on this server (`cwd`) or on its connected
 * computer (`remoteCwd`): a patch that sets the first ends the second. */
export function oneFolder<T extends { cwd?: string; remoteCwd?: string }>(patch: T): T {
  return Object.hasOwn(patch, "cwd") && !Object.hasOwn(patch, "remoteCwd") ? { ...patch, remoteCwd: undefined } : patch;
}

/** What the remote validation needs from the Tailcat service. */
export interface RemoteCwdDeps {
  /** the person asking, as the remote sessions know them; none = no remote */
  principalId: string | undefined;
  botId: string;
  sessions: {
    list(principalId: string, botId: string): Array<{ id: string; os: RemoteSessionOs; state: string }>;
    listDir(principalId: string, botId: string, id: string, requested: unknown): Promise<ListResult>;
  };
}

/** The working folder of a bot that has a connected remote computer lives on
 * THAT machine: it is checked there (absolute in the remote OS's spelling,
 * an existing folder, read over the Tailcat listing the folder picker uses),
 * never against this server's disk. Unreachable or refused = not accepted,
 * with the listing's own message. A bot with no connected computer falls back
 * to the server-local check. */
export async function validateBotCwdFor(input: unknown, remote: RemoteCwdDeps): Promise<CwdValidation> {
  if (input === null || input === undefined) return validateBotCwd(input ?? null);
  if (typeof input !== "string") return validateBotCwd(input);
  const trimmed = input.trim();
  if (!trimmed) return { ok: true, cwd: null };
  const session = remote.principalId
    ? remote.sessions.list(remote.principalId, remote.botId).find((row) => row.state === "connected")
    : undefined;
  if (!session || !remote.principalId) return validateBotCwd(input);
  const dir = safeRemoteDir(trimmed, session.os);
  if (!dir) return { ok: false, error: "working folder must be an absolute path" };
  const listed = await remote.sessions.listDir(remote.principalId, remote.botId, session.id, dir);
  if ("error" in listed) {
    if (listed.status === 404) return { ok: false, error: "that folder doesn't exist on the bot's computer" };
    if (listed.status === 400) return { ok: false, error: "that path is not a folder on the bot's computer" };
    return { ok: false, error: listed.error };
  }
  return { ok: true, cwd: null, remoteCwd: listed.listing.path };
}

/** The folder of the bot's connected computer a conversation works in: its
 * own, or the bot's while it has not started anywhere yet. For that
 * computer's tools and for showing it, never a path of this server. */
export function remoteFolderOf(task: { cwd?: string | null; remoteCwd?: string } | null | undefined, bot: { remoteCwd?: string } | null | undefined): string | undefined {
  return task?.remoteCwd ?? (task?.cwd === undefined ? bot?.remoteCwd : undefined);
}

/** What a conversation's first turn pins (store.ts pinTaskCwd). `cwd`, where
 * it runs on this server: a project's folder first
 * (server/projects/project-turn.ts), then the bot's, then its private one;
 * null when it already ran before folders existed. Beside it, for that
 * computer's tools only, the folder chosen on the connected computer. */
export function firstFolders(
  task: { cwd?: string | null; remoteCwd?: string; resumeCursors: Record<string, unknown> },
  bot: { cwd?: string; remoteCwd?: string },
  projectFolder: string | undefined,
  privateFolder: string | undefined,
): { cwd: string | null; remoteCwd?: string } {
  if (Object.keys(task.resumeCursors).length > 0) return { cwd: null };
  const remoteCwd = projectFolder ? undefined : remoteFolderOf(task, bot);
  return { cwd: projectFolder ?? bot.cwd ?? privateFolder ?? null, ...(remoteCwd ? { remoteCwd } : {}) };
}
