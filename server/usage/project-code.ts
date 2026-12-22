// The project a cost is counted under (GAP-7, #9211), found when the cost is
// recorded. The name is written on the row, so a later move or rename never
// rewrites what was already booked. Every writer of the usage ledger passes
// its row through here.

type Filed = { projectId?: string } | undefined;
type Named = { name?: string } | undefined;

/** The reads this needs; server/store.ts's Store has all of them. */
export interface ProjectCodeStore {
  taskByThread(botId: string, threadId: string): Filed;
  project(botId: string, projectId: string): Named;
  groupByThread(threadId: string): { id: string } | undefined;
  groupTaskByThread(groupId: string, threadId: string): Filed;
  groupProject(groupId: string, projectId: string): Named;
}

function projectOf(store: ProjectCodeStore, botId: string, threadId: string): Named {
  const task = store.taskByThread(botId, threadId);
  if (task) return task.projectId ? store.project(botId, task.projectId) : undefined;
  // a group conversation belongs to the group, not to the bot that spoke
  const group = store.groupByThread(threadId);
  const projectId = group && store.groupTaskByThread(group.id, threadId)?.projectId;
  return projectId ? store.groupProject(group.id, projectId) : undefined;
}

/** `row` with the code of its conversation's project; unchanged without one. */
export function withProjectCode<Row extends { botId: string; threadId: string }>(store: ProjectCodeStore, row: Row): Row & { projectCode?: string } {
  const name = projectOf(store, row.botId, row.threadId)?.name;
  return name ? { ...row, projectCode: name } : row;
}
