// A project's binary files where the turn's tools run (M-20261216-012, plan
// lot P3b). On an organization server the bot's tools run in the person's
// server environment or on their own computer, where the bot's folder on
// this server does not exist: workspace_read reads a text file from here,
// but a PDF or an Office file needs the tools. They ride the attachments'
// own path (server/attachments/attachment-staging.ts): copied lazily, at the
// turn's first tool call, into the same target, and only for the project
// person's own thread (server/projects/project-turn.ts). A solo server's
// engine opens them in place, so nothing is copied there.
import { closeSync, openSync, readSync } from "node:fs";
import { extname, join } from "node:path";

import type { BotProjectContent } from "../../shared/wire-projects.ts";
import type { TurnAttachedFile } from "../attachments/attachment-staging.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { listProjectFiles, projectFilesPath, type ProjectFile } from "./project-content.ts";

const TEXT = new Set([".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml", ".toml", ".xml", ".html", ".htm", ".css", ".js", ".ts", ".py", ".sh", ".sql", ".ini", ".conf", ".cfg", ".log", ".svg"]);

/** Text the bot reads with workspace_read: a text extension and no NUL in
 * its first bytes. Anything else is binary and is staged. */
export function isTextProjectFile(name: string, absolute: string): boolean {
  if (!TEXT.has(extname(name).toLowerCase())) return false;
  let fd: number | undefined;
  try {
    fd = openSync(absolute, "r");
    const head = Buffer.alloc(8192);
    const read = readSync(fd, head, 0, head.length, 0);
    return !head.subarray(0, read).includes(0);
  } catch {
    return true;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** One project file in the attachments' shape: its stored name starts with
 * the project id, so two projects' "brief.pdf" stay apart where they land. */
export function stagedProjectFile(projectId: string, file: ProjectFile, folder: string): TurnAttachedFile {
  return { start: 0, end: 0, file: `${projectId}${extname(file.name).toLowerCase()}`, serverPath: join(folder, file.name), name: file.name, bytes: file.bytes };
}

/** The binary files of the turn's project, to copy where its tools run. */
export function projectStagedFiles(botId: string, project: { id: string; project?: BotProjectContent } | undefined): TurnAttachedFile[] {
  if (!project?.project) return [];
  const folder = join(workspaceDir(botId), ...projectFilesPath(project.id).split("/"));
  return listProjectFiles(botId, project.id)
    .filter((file) => !isTextProjectFile(file.name, join(folder, file.name)))
    .map((file) => stagedProjectFile(project.id, file, folder));
}
