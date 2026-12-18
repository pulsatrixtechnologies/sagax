// @ts-nocheck
/** agentApiSourceFile (#1388). Pure move from server/index.ts. */
import { SEND_FILE_MAX_BYTES as AGENT_SEND_FILE_MAX_BYTES } from "../agent-api.ts";
import { join, sep } from "node:path";
import { statSync, realpathSync } from "node:fs";
import { ATTACHMENTS_DIR } from "../attachments/attachments.ts";
import { inProjectsFolder } from "../projects/project-paths.ts";
export type Host = Record<string, any>;

export function createAgentApiSourceFile(getHost: () => Host): any {
function agentApiSourceFile(from: BotRecord, sourceThreadId: string, relative: string): { path: string; bytes: number } | Refusal {
  const host = getHost();
  const { agentRefuse } = host;
  const roots = host.messageFileRootsForThread(from.id, sourceThreadId).filter((root) => root !== ATTACHMENTS_DIR);
  // M-20261216-012: a project's folder stays out where the source
  // conversation's verdict shuts it, the person of its turn named
  const closed = host.closedProjectsForThread(from.id, sourceThreadId, [host.turnSpeakerPrincipals.get(sourceThreadId)]).flatMap((workspace) => {
    try { return [realpathSync(workspace)]; } catch { return []; }
  });
  for (const root of roots) {
    const candidate = join(root, relative);
    try {
      const real = realpathSync(candidate);
      const realRoot = realpathSync(root);
      if (real !== realRoot && !real.startsWith(`${realRoot}${sep}`)) continue;
      if (closed.some((workspace) => inProjectsFolder(workspace, real))) continue;
      const info = statSync(real);
      if (!info.isFile()) continue;
      if (info.size > AGENT_SEND_FILE_MAX_BYTES) return agentRefuse(413, "file_too_large", `${relative} is larger than 25 MiB.`);
      return { path: real, bytes: info.size };
    } catch {
      // not in this root
    }
  }
  return agentRefuse(404, "file_not_found", `No file ${relative} in your workspace.`);

}
  return agentApiSourceFile;
}
