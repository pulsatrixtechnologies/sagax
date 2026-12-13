import { relative, sep } from "node:path";
import { workspaceDir } from "../workspace/workspace.ts";
import { WorkspacePathError } from "../workspace/workspace-files.ts";
import { resolvedSkillFiles } from "./skills.ts";

interface PersonalSkill {
  name: string;
  enabled?: boolean;
  shadowed?: boolean;
  files?: string[];
}

function inPackage(file: string, skill: { files?: string[] }): boolean {
  return file === "SKILL.md" || skill.files?.includes(file) === true;
}

/** A path from an earlier skills_list is a reference, never a grant. The
 * inventory verifies the current guide and companion digests on each read.
 * Keep the selected server revision even when a mounted copy is older. */
export function authorizePrivateSkillRead(
  botId: string,
  path: string,
  personal: () => readonly PersonalSkill[],
  personalRoot: () => string | undefined,
): string | undefined {
  if (path.startsWith("capability-skills/")) {
    const match = /^capability-skills\/me\/skills\/([^/]+)\/(.+)$/.exec(path);
    const skill = match && personal().find(row => row.name === match[1] && row.enabled && !row.shadowed);
    if (match && skill && inPackage(match[2]!, skill)) return personalRoot();
  } else if (path.startsWith("skills/")) {
    const workspace = workspaceDir(botId);
    for (const skill of resolvedSkillFiles(botId)) {
      if (!skill.file) continue;
      const guide = relative(workspace, skill.file).split(sep).join("/");
      const folder = guide.slice(0, guide.lastIndexOf("/") + 1);
      if (!path.startsWith(folder) || !inPackage(path.slice(folder.length), skill)) continue;
      if (personal().some(row => row.enabled && !row.shadowed && row.name === skill.name)) break;
      return undefined;
    }
  } else return undefined;
  throw new WorkspacePathError(`no such file: ${path}`, 404);
}
