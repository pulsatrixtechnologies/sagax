import type { Bot } from "@/state/store";
import type { ArtifactSummary } from "../../shared/artifacts";
import type { PublishedPageSummary } from "../../shared/published-pages";
import type { ThreadFile } from "./chat-files";
import { artifactsKeptForThreads, libraryItems, type LibraryItem } from "./library-items";
import { threadProject } from "./project-view";
import { projectList } from "./projects";

type ProjectBot = Pick<Bot, "id" | "ownerUserId" | "hidden" | "projects" | "tasks">;

export interface ProjectDeliverable {
  botId: string;
  projectId: string;
  threadId: string;
  item: LibraryItem;
}

/** Join authorized Library results to current project membership on every read.
 * No retained rows: a move or loss of access also applies to cached files. */
export function projectDeliverables(
  bots: readonly ProjectBot[],
  viewerId: string,
  files: readonly ThreadFile[],
  artifacts: readonly ArtifactSummary[],
  pages: readonly PublishedPageSummary[] = [],
): ProjectDeliverable[] {
  const visible = new Set(projectList(bots, viewerId).map(({ project }) => project));
  const rows: ProjectDeliverable[] = [];
  for (const bot of bots) {
    const threads = new Map<string, string>();
    for (const task of bot.tasks ?? []) {
      if (!task.projectId || task.archivedAt !== undefined) continue;
      const project = threadProject({ projects: bot.projects, tasks: [task] }, task.threadId);
      if (project && visible.has(project)) threads.set(task.threadId, project.id);
    }
    if (!threads.size) continue;

    // Scope before the catalogue folds former artifacts into pages by id.
    const belongs = (source: { botId?: string; threadId?: string }) =>
      source.botId === bot.id && !!source.threadId && threads.has(source.threadId);
    // No bot-wide favorites or popped artifacts outside these threads.
    const kept = artifactsKeptForThreads(
      artifacts.filter((artifact) => artifact.botId === bot.id), new Set(threads.keys()), new Set(),
    );
    const items = libraryItems(
      files.filter(belongs),
      kept,
      pages.filter((page) => belongs(page.artifact ?? page)),
    );
    const seen = new Set<string>();
    for (const item of items) {
      const source = item.kind === "file" ? item.file : item.kind === "page" ? item.page : item.artifact;
      const threadId = source.threadId;
      const projectId = threadId && threads.get(threadId);
      if (!threadId || !projectId) continue;
      const key = JSON.stringify([threadId, item.kind, source.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ botId: bot.id, projectId, threadId, item });
    }
  }
  return rows;
}
