// @ts-nocheck
/** claudeArtifactWorkspaceFile (#1388). Pure move from server/index.ts. */
import { isAbsolute, join, sep } from "node:path";
import { realpathSync, statSync } from "node:fs";
import { inProjectsFolder } from "../projects/project-paths.ts";
export type Host = Record<string, any>;

export function createClaudeArtifactWorkspaceFile(getHost: () => Host): any {
/** `threadId`: the conversation the file is published from. A project's
 * folder stays out where its verdict shuts it, the turn's person named
 * (M-20261216-012, closedProjectsForThread). */
function claudeArtifactWorkspaceFile(botId: string, file: string, threadId: string) {
  const host = getHost();

  try {
    const root = realpathSync(host.workspaceDir(botId));
    const resolved = realpathSync(isAbsolute(file) ? file : join(root, file));
    if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) return null;
    const closed = host.closedProjectsForThread(botId, threadId, [host.turnSpeakerPrincipals.get(threadId)]);
    if (closed.some((workspace) => inProjectsFolder(realpathSync(workspace), resolved))) return null;
    return statSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }

}
  return claudeArtifactWorkspaceFile;
}
