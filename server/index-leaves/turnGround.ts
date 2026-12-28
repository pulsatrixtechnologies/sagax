/** Where what a turn asks is done, for the reader of what an email's turn may change (workspace/engine-settings-reach.ts):
 * on another machine, or on this one, and in which project. What cannot be told is read as this machine. */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { DATA_DIR } from "../config.ts";
import type { Ground } from "../workspace/engine-settings-reach.ts";

type Host = Record<string, any>;
/** This server's own tools for the person's environment, their computer and the cloud one: none of them is this machine. */
const OTHER_COMPUTERS = new Set(["sagax-environment", "sagax-desktop", "sagax-computer", "computer"]);
const PARENTS_MAX = 32;

/** The folder this conversation works in when the person gave it one, then those above it up to its repository's. */
function projectsOf(host: Host, bot: any, threadId: string): string[] {
  const folder = host.store?.taskByThread?.(bot.id, threadId)?.cwd ?? bot.cwd;
  return projectFolders(folder);
}

export function projectFolders(folder: unknown): string[] {
  if (typeof folder !== "string" || !folder) return [];
  const rel = relative(DATA_DIR, folder);
  if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return [];
  const folders = [resolve(folder)];
  while (folders.length < PARENTS_MAX && !existsSync(join(folders.at(-1)!, ".git")) && dirname(folders.at(-1)!) !== folders.at(-1)) folders.push(dirname(folders.at(-1)!));
  return existsSync(join(folders.at(-1)!, ".git")) ? folders : folders.slice(0, 1);
}

export function turnGround(host: Host, bot: any, event: { threadId: string; mcpTool?: string; tool?: string; accountConnector?: boolean; connectorHub?: boolean }): Ground {
  const server = /^(?:mcp__)?(.+?)__/.exec(event.mcpTool ?? event.tool ?? "")?.[1];
  let elsewhere = event.accountConnector === true || event.connectorHub === true;
  try {
    if (server !== undefined) elsewhere ||= host.foreignMcpServerNames(bot, event.threadId).includes(server) ? host.foreignMcpServerNames.elsewhere?.(bot, event.threadId, server) === true : OTHER_COMPUTERS.has(server);
  } catch { /* read as this machine */ }
  return { elsewhere, projects: projectsOf(host, bot, event.threadId) };
}
