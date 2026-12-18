// Where a project's conversation starts (M-20261216-012, plan section 6):
// the project is the order the person gave for its conversations, read by
// the one start rule (shared/turn-start.ts) as the place the thread was
// "opened with", so Auto stays Auto (AGENTS.md "Computers and browsers"):
//   - the place: cloud, This computer or the Local VM (Auto: nothing);
//   - the folder, pinned at the first turn only (store.pinTaskCwd), when it
//     lives on this server;
//   - which of the person's computers, when their words name none.
// Only the project person's thread gets any of it (threadProject).
import type { BotProjectContent } from "../../shared/wire-projects.ts";
import { projectServerFolder, threadProject } from "../threads/folder-project.ts";

type ProjectBot<F> = { projects?: F[]; tasks?: Array<{ threadId: string; projectId?: string; ownerPrincipalId?: string }> };
type Folder = { id: string; project?: BotProjectContent };

/** The project of a turn's thread, or nothing. */
export function turnProject<F extends Folder>(bot: ProjectBot<F>, threadId: string, owner: string | (() => string)): F | undefined {
  return threadProject(bot, (bot.tasks ?? []).find((task) => task.threadId === threadId), owner);
}

/** The place the project's conversations start on; null under Auto. */
export function projectStartPlace(project: Folder | undefined): "cloud" | "this_computer" | "local_vm" | null {
  const where = project?.project?.place?.where;
  return where === "cloud" || where === "this_computer" || where === "local_vm" ? where : null;
}

/** The project's folder for its first turn, when it lives on this server. */
export function projectStartFolder(project: Folder | undefined): string | undefined {
  return projectServerFolder(project?.project?.place);
}

/** Which of the person's computers the project names, when it is one of
 * theirs this turn: the person's own words still win (M-20261129-036). */
export function projectComputerKey(project: Folder | undefined, computers: ReadonlyArray<{ key: string }>): string | null {
  const place = project?.project?.place;
  if (!place?.device || (place.where !== "this_computer" && place.where !== "local_vm")) return null;
  return computers.some((computer) => computer.key === place.device) ? place.device : null;
}
