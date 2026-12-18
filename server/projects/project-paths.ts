// The path rules of a project's folder (M-20261216-012): projects/<id>/ of
// the bot's workspace is its person's (server/projects/project-content.ts,
// which re-exports these). A leaf with no workspace imports, so every file
// reader can apply the same rule: workspace_read, the bot's Files and zip,
// the console's file roots, chat links, attach_file, send_prompt files and
// claude_artifact files.
import { isAbsolute, relative, sep } from "node:path";

export const PROJECTS_DIR = "projects";

/** Whether a workspace path is projects/ or under it, whatever its case: a
 * disk that ignores case opens Projects/ as projects/, and APFS folds the
 * long s too (`projectſ/` opens projects/), which NFKC turns into "s". */
export function isProjectsPath(path: string): boolean {
  const shown = path.trim().replace(/^\.\/+/, "").normalize("NFKC").toLowerCase();
  return shown === PROJECTS_DIR || shown.startsWith(`${PROJECTS_DIR}/`);
}

/** Whether a real host path is projects/ of this real workspace folder or
 * under it, whatever its case (isProjectsPath on the rest): the one test for
 * a path on disk, wherever a file of the bot's folders is read for a
 * conversation (server/messages/message-file.ts, agentApiSourceFile.ts,
 * claudeArtifactWorkspaceFile.ts, orgBotFileRoots.ts). Both are realpaths. */
export function inProjectsFolder(workspace: string, real: string): boolean {
  const rest = relative(workspace, real);
  if (!rest || rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest)) return false;
  return isProjectsPath(rest.split(sep).join("/"));
}

/** Who may read projects/: the project person (the bot's owner) only. Every
 * reader named (the turn's person, the conversation's people, the person
 * opening a link) must be them, and someone must be named. */
export function mayReadProjects(readers: ReadonlyArray<string | undefined>, projectPerson: string): boolean {
  const person = projectPerson.trim().toLowerCase();
  const named = readers.map((reader) => reader?.trim().toLowerCase() ?? "").filter(Boolean);
  return Boolean(person) && named.length > 0 && named.every((reader) => reader === person);
}
