// A project's instructions and files (M-20261216-012, D-20261216-056): they
// live in the bot's folder under projects/<id>/ (docs/bot-workspace.md),
// INSTRUCTIONS.md for the text and files/ for what the person drops in. The
// text stays in the file: the folder record carries only the summary
// (shared/wire-projects.ts), which the routes rewrite after each change so
// every device refreshes with the bot event. One store per thing: the
// workspace writes go through server/workspace/workspace-manage.ts.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { readAtRestSync } from "../encryption/content-at-rest.ts";
import { RULES_MAX_BYTES, RULES_MAX_LINES } from "../rules/rule-sets.ts";
import { memoryLineCount, workspaceDir } from "../workspace/workspace.ts";
import { WorkspacePathError } from "../workspace/workspace-files.ts";
import {
  WORKSPACE_UPLOAD_MAX_BYTES,
  deleteWorkspaceEntry,
  isWorkspaceSegment,
  writeWorkspaceBytes,
  type WorkspaceManageResult,
} from "../workspace/workspace-manage.ts";

export const PROJECTS_DIR = "projects";
/** The instructions load every turn of the project, so they keep a rule
 * set's budget (server/rules/rule-sets.ts): longer text is cut with a note. */
export const PROJECT_INSTRUCTIONS_MAX_BYTES = RULES_MAX_BYTES;
export const PROJECT_INSTRUCTIONS_MAX_LINES = RULES_MAX_LINES;
export { WORKSPACE_UPLOAD_MAX_BYTES as PROJECT_FILE_MAX_BYTES };

const PROJECT_ID = /^[\w-]{1,80}$/;

function checkId(projectId: string): string {
  if (!PROJECT_ID.test(projectId)) throw new WorkspacePathError("no such project", 404);
  return projectId;
}

export const projectFolderPath = (projectId: string): string => `${PROJECTS_DIR}/${checkId(projectId)}`;
export const projectInstructionsPath = (projectId: string): string => `${projectFolderPath(projectId)}/INSTRUCTIONS.md`;
export const projectFilesPath = (projectId: string): string => `${projectFolderPath(projectId)}/files`;

export interface ProjectInstructions {
  text: string;
  bytes: number;
  lines: number;
  maxBytes: number;
  maxLines: number;
  over: boolean;
}

export interface ProjectFile {
  name: string;
  path: string;
  bytes: number;
  modifiedAt: number;
}

/** The instructions as the card edits them: empty when there are none. */
export function readProjectInstructions(botId: string, projectId: string): ProjectInstructions {
  const file = join(workspaceDir(botId), ...projectInstructionsPath(projectId).split("/"));
  let text = "";
  try {
    text = readAtRestSync(file).toString("utf8");
  } catch {
    text = "";
  }
  const bytes = Buffer.byteLength(text, "utf8");
  const lines = text ? memoryLineCount(text) : 0;
  return {
    text, bytes, lines,
    maxBytes: PROJECT_INSTRUCTIONS_MAX_BYTES,
    maxLines: PROJECT_INSTRUCTIONS_MAX_LINES,
    over: bytes > PROJECT_INSTRUCTIONS_MAX_BYTES || lines > PROJECT_INSTRUCTIONS_MAX_LINES,
  };
}

export type ProjectWrite =
  | { ok: true; summary: { bytes: number; updatedAt: number } | null }
  | { ok: false; status: number; code: string; error: string };

const refused = (result: Extract<WorkspaceManageResult, { ok: false }>): ProjectWrite => ({
  ok: false,
  status: result.code === "too-large" ? 413 : result.code === "missing" ? 404 : result.code === "exists" ? 409 : 400,
  code: result.code,
  error: result.error,
});

/** Saves the instructions (blank text removes the file). Over the byte
 * budget: 413 and nothing saved. Past the line budget it is saved, and the
 * prompt cuts it with a note naming the file. */
export function writeProjectInstructions(botId: string, projectId: string, text: string): ProjectWrite {
  const path = projectInstructionsPath(projectId);
  if (!text.trim()) {
    const removed = deleteWorkspaceEntry(botId, path);
    if (!removed.ok && removed.code !== "missing") return refused(removed);
    return { ok: true, summary: null };
  }
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > PROJECT_INSTRUCTIONS_MAX_BYTES) {
    return { ok: false, status: 413, code: "over-budget", error: `The instructions are ${bytes} bytes; a project keeps at most ${PROJECT_INSTRUCTIONS_MAX_BYTES}.` };
  }
  const written = writeWorkspaceBytes(botId, path, Buffer.from(text, "utf8"), { overwrite: true });
  if (!written.ok) return refused(written);
  return { ok: true, summary: { bytes, updatedAt: Date.now() } };
}

/** The project's files, by name. Folders and links inside files/ are left
 * out: the card lists what the bot reads. */
export function listProjectFiles(botId: string, projectId: string): ProjectFile[] {
  const dir = join(workspaceDir(botId), ...projectFilesPath(projectId).split("/"));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => {
      try {
        const stat = lstatSync(join(dir, name));
        return stat.isFile() ? [{ name, path: `${projectFilesPath(projectId)}/${name}`, bytes: stat.size, modifiedAt: Math.round(stat.mtimeMs) }] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A file name the card may write: one segment, the Files list's own rule. */
export function projectFileName(name: unknown): string | null {
  return typeof name === "string" && isWorkspaceSegment(name.trim()) ? name.trim() : null;
}

/** Adds (or replaces, with `overwrite`) one file of the project. */
export function writeProjectFile(botId: string, projectId: string, name: string, bytes: Buffer, overwrite: boolean): ProjectWrite {
  const written = writeWorkspaceBytes(botId, `${projectFilesPath(projectId)}/${name}`, bytes, { overwrite });
  return written.ok ? { ok: true, summary: null } : refused(written);
}

export function deleteProjectFile(botId: string, projectId: string, name: string): ProjectWrite {
  const removed = deleteWorkspaceEntry(botId, `${projectFilesPath(projectId)}/${name}`);
  return removed.ok ? { ok: true, summary: null } : refused(removed);
}

/** Deleting a project takes its projects/<id>/ folder with it; its
 * conversations stay (the folder delete keeps threads). */
export function removeProjectContent(botId: string, projectId: string): void {
  deleteWorkspaceEntry(botId, projectFolderPath(projectId), { recursive: true });
}

/** Whether a workspace path is projects/ or under it, whatever its case: a
 * disk that ignores case opens Projects/ as projects/, and APFS folds the
 * long s too (`projectſ/` opens projects/), which NFKC turns into "s". */
export function isProjectsPath(path: string): boolean {
  const shown = path.trim().replace(/^\.\/+/, "").normalize("NFKC").toLowerCase();
  return shown === PROJECTS_DIR || shown.startsWith(`${PROJECTS_DIR}/`);
}

/** workspace_read of projects/: the project person's own turn in their own
 * thread only (the bot's owner). Every reader named (the turn's person, the
 * thread's person) must be them; anyone else gets "no such file", never the
 * text, as for a personal skill (server/skills/private-skill-read.ts). */
export function authorizeProjectRead(path: string, readers: ReadonlyArray<string | undefined>, projectPerson: string): void {
  if (!isProjectsPath(path)) return;
  const person = projectPerson.trim().toLowerCase();
  const named = readers.map((reader) => reader?.trim().toLowerCase() ?? "").filter(Boolean);
  if (person && named.length && named.every((reader) => reader === person)) return;
  throw new WorkspacePathError(`no such file: ${path}`, 404);
}
