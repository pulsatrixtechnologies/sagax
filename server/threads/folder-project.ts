// The project rules of a folder edit (M-20261216-012): what a `project`
// sub-object may say, which thread a folder admits, and how the summary is
// written onto the folder record. Kept out of store.ts so the store and the
// request parsers share one path without a cycle.
import type { BotProjectContent, BotProjectPlace } from "../../shared/wire-projects.ts";

/** What a folder edit may change in the project. `instructions` and `files`
 * are the content summary: the server writes them after a change of
 * projects/<id>/ (server/projects/project-content.ts), never a request. */
export type FolderProjectPatch = {
  description?: string | null;
  place?: BotProjectPlace | null;
  instructions?: BotProjectContent["instructions"] | null;
  files?: number | null;
};

const WHERES = ["auto", "cloud", "this_computer", "local_vm"] as const;

/** The `project` key of a folder body (an edit only): description and
 * place, null clearing one; every other key, shape or length is refused. */
export function parseFolderProject(value: unknown): { ok: true; patch: FolderProjectPatch } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length === 0) {
    return { ok: false, error: "project must say description, place, or both" };
  }
  const fields = value as { description?: unknown; place?: unknown };
  if (Object.keys(fields).some((key) => key !== "description" && key !== "place")) {
    return { ok: false, error: "unsupported project setting" };
  }
  const patch: FolderProjectPatch = {};
  if (fields.description !== undefined) {
    if (fields.description === null) patch.description = null;
    else if (typeof fields.description === "string") {
      const text = fields.description.trim();
      if (!text) patch.description = null;
      else if (text.length <= 300) patch.description = text;
      else return { ok: false, error: "project description must be at most 300 characters, or null to clear it" };
    } else return { ok: false, error: "project description must be text, or null to clear it" };
  }
  if (fields.place !== undefined) {
    if (fields.place === null) patch.place = null;
    else {
      const place = fields.place as Record<string, unknown>;
      const badText = (v: unknown, max: number) => typeof v !== "string" || !v.trim() || v.trim().length > max;
      if (typeof place !== "object" || !WHERES.includes(place.where as (typeof WHERES)[number]) ||
        Object.keys(place).some((key) => !["where", "device", "folder"].includes(key)) ||
        (place.device !== undefined && badText(place.device, 120)) ||
        (place.folder !== undefined && badText(place.folder, 4096)) ||
        // Auto: the bot picks per task, so no computer and no folder.
        (place.where === "auto" && Object.keys(place).length > 1)) {
        return { ok: false, error: "project place must be auto, cloud, this_computer or local_vm, with an optional device and folder (never on auto), or null to follow Auto" };
      }
      patch.place = {
        where: place.where as BotProjectPlace["where"],
        ...(typeof place.device === "string" ? { device: place.device.trim() } : {}),
        ...(typeof place.folder === "string" ? { folder: place.folder.trim() } : {}),
      };
    }
  }
  return { ok: true, patch };
}

/** A thread files freely under a plain folder; a folder carrying `project`
 * takes only the project person's threads. */
export function folderAdmitsThread(folder: { project?: unknown }, threadIsProjectPerson: boolean): boolean {
  return !folder.project || threadIsProjectPerson;
}

/** Writes a project sub-object patch onto a folder record in place; the
 * sub-object is removed when nothing of it is left. */
export function applyProjectPatch(patch: FolderProjectPatch, folder: { project?: BotProjectContent }): void {
  const next: BotProjectContent = { ...(folder.project ?? { updatedAt: 0 }) };
  if (patch.description !== undefined) {
    if (patch.description === null) delete next.description;
    else next.description = patch.description;
  }
  if (patch.place !== undefined) {
    if (patch.place === null) delete next.place;
    else next.place = patch.place;
  }
  if (patch.instructions !== undefined) {
    if (patch.instructions === null) delete next.instructions;
    else next.instructions = patch.instructions;
  }
  if (patch.files !== undefined) {
    if (!patch.files) delete next.files;
    else next.files = patch.files;
  }
  if (next.description === undefined && next.place === undefined && next.instructions === undefined && next.files === undefined) {
    delete folder.project;
    return;
  }
  next.updatedAt = Date.now();
  folder.project = next;
}
/** The project folder a thread works in, when the folder lives on this
 * server: a cloud place, or This computer without a device (a solo server
 * is the computer). On a person's other computer the folder stays theirs:
 * the project part of the prompt names it (server/projects/project-prompt.ts). */
export function projectServerFolder(place: BotProjectPlace | undefined): string | undefined {
  if (!place?.folder) return undefined;
  return place.where === "cloud" || (place.where === "this_computer" && !place.device) ? place.folder : undefined;
}

/** The project of one thread: its folder carries `project` and the thread is
 * the project person's (the bot owner's; an older thread without an owner is
 * the owner's). Anyone else's thread in that folder gets nothing of it. */
export function threadProject<F extends { id: string; project?: BotProjectContent }>(
  bot: { projects?: F[] },
  task: { projectId?: string; ownerPrincipalId?: string } | undefined,
  owner: string | (() => string),
): F | undefined {
  if (!task?.projectId) return undefined;
  const folder = (bot.projects ?? []).find((entry) => entry.id === task.projectId);
  if (!folder?.project) return undefined;
  // read only for a thread in a project: a turn elsewhere never asks
  const projectPerson = (typeof owner === "function" ? owner() : owner).trim().toLowerCase();
  const person = (task.ownerPrincipalId?.trim() || projectPerson).trim().toLowerCase();
  return person === projectPerson ? folder : undefined;
}
