// The project a cost is counted under (GAP-7, #9211), found when the cost is
// recorded. The name is written on the row, so a later move or rename never
// rewrites what was already booked. Every writer of the usage ledger passes
// its row through here.
import { isSurfaceBot } from "../temporary-agents.ts";

type Filed = { projectId?: string } | undefined;
type Named = { name?: string } | undefined;

/** The reads this needs; server/store.ts's Store has all of them. */
export interface ProjectCodeStore {
  bot(botId: string): { temporary?: { surface?: unknown } } | null | undefined;
  taskByThread(botId: string, threadId: string): Filed;
  project(botId: string, projectId: string): Named;
}

function projectOf(store: ProjectCodeStore, botId: string, threadId: string): Named {
  const projectId = store.taskByThread(botId, threadId)?.projectId;
  return projectId ? store.project(botId, projectId) : undefined;
}

/** `row` with the code of its conversation's project; unchanged without one.
 * A row of a person's private Chat bot is marked as one here too (a voice row
 * has no other mark), so others never read its project (surface-usage.ts). */
export function withProjectCode<Row extends { botId: string; threadId: string }>(store: ProjectCodeStore, row: Row): Row & { projectCode?: string; surface?: true } {
  const name = projectOf(store, row.botId, row.threadId)?.name;
  const surface = isSurfaceBot(store.bot(row.botId));
  if (!name && !surface) return row;
  return { ...row, ...(name ? { projectCode: name } : {}), ...(surface ? { surface: true as const } : {}) };
}
