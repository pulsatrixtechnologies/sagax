// The person's projects (M-20261216-012), read from the bots they
// already have: each bot's folders carry `project` when they hold
// content, and each bot's threads carry `projectId`. Pure data for the
// screens: own bots only (never another person's, never archived),
// folders that carry `project` only (an ordinary folder is the label
// it is today), most recent activity first, ties keep the person's
// order.

import type { BotProject } from "../../shared/wire";

/** Where a project says its conversations live. Absent whole: Auto,
 * the bot chooses per task. `device` is the person's computer id
 * (never shown; its label is), `folder` the folder there (absent: the
 * bot's own). */
export interface ProjectSummaryPlace {
  where: "auto" | "cloud" | "this_computer" | "local_vm" | "browser";
  device?: string;
  folder?: string;
}

/** What makes a folder of threads a project (M-20261216-012), absent
 * while the person has put nothing in it. The server lot carries the
 * same shape on the wire's folder record; until then this is the one
 * client reading of it, like the file's other "Like" types. */
export interface ProjectSummary {
  description?: string;
  place?: ProjectSummaryPlace;
  /** Summary only: the instructions text stays in the bot's folder. */
  instructions?: { bytes: number; updatedAt: number };
  files?: number;
  updatedAt: number;
}

/** A folder record that may carry the project summary. */
export type ProjectFolder = BotProject & { project?: ProjectSummary };

/** One folder of threads that carries content: a project. */
export interface ProjectEntry {
  /** The folder record itself, summary included (place, instructions,
   * files): the screens read it, never a copy. */
  project: ProjectFolder;
  /** The bot it belongs to, by id and name (two projects of the same
   * name on two bots stay apart). */
  bot: { id: string; name: string };
  /** Epoch ms of the newest open conversation; the project summary's own
   * updatedAt when it has none (a new project still sorts by when it
   * was made). 0 when neither is known. */
  activity: number;
  /** Open conversations (archived ones never count). */
  conversationCount: number;
}

export interface ProjectListBot {
  id: string;
  name?: string;
  /** Another person's bot: its projects never reach this list. */
  ownerUserId?: string | null;
  /** Archived: its projects leave the list, and come back with it. */
  hidden?: boolean;
  projects?: ProjectFolder[];
  tasks?: Array<{ id?: string; projectId?: string | null; updatedAt?: number; createdAt?: number; archivedAt?: number }>;
}

const stamp = (task: { updatedAt?: number; createdAt?: number }): number =>
  typeof task.updatedAt === "number" && Number.isFinite(task.updatedAt) ? task.updatedAt
    : typeof task.createdAt === "number" && Number.isFinite(task.createdAt) ? task.createdAt : 0;

export function projectList(bots: readonly ProjectListBot[], viewerId: string): ProjectEntry[] {
  const entries: ProjectEntry[] = [];
  for (const bot of bots) {
    // Only the person's own, live bots. An absent owner is the viewer's
    // (an older record: the org owner is the owner).
    if (bot.hidden === true) continue;
    if (bot.ownerUserId != null && bot.ownerUserId.toLowerCase() !== viewerId.toLowerCase()) continue;
    for (const project of bot.projects ?? []) {
      // An ordinary folder (no `project`) is the label it is today, not
      // a project.
      if (!project?.project) continue;
      if (typeof project.id !== "string" || typeof project.name !== "string" || !project.name.trim()) continue;
      const threads = (bot.tasks ?? []).filter((task) => task.projectId === project.id && task.archivedAt === undefined);
      const activity = Math.max(threads.reduce((best, task) => Math.max(best, stamp(task)), 0), project.project.updatedAt ?? 0);
      entries.push({ project, bot: { id: bot.id, name: bot.name ?? "" }, activity, conversationCount: threads.length });
    }
  }
  return entries.sort((a, b) => b.activity - a.activity);
}