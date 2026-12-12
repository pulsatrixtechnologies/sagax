type Thread = { threadId: string };
const positions = new WeakMap<readonly Thread[], Map<string, number>>();

// Store replaces task lists on create/delete. Check the slot too, since
// rollback or a reorder may edit the same list in place.
export function taskIn<T extends Thread>(tasks: readonly T[] | undefined, id: string): T | undefined {
  if (!tasks) return undefined;
  const known = positions.get(tasks);
  const slot = known?.get(id);
  if (slot !== undefined && tasks[slot]?.threadId === id) return tasks[slot];
  if (known && slot === undefined && !tasks.some(task => task.threadId === id)) return undefined;

  const index = new Map<string, number>();
  tasks.forEach((task, at) => {
    if (!index.has(task.threadId)) index.set(task.threadId, at);
  });
  positions.set(tasks, index);
  const at = index.get(id);
  return at === undefined ? undefined : tasks[at];
}

export function firstTaskIn<T extends Thread>(owners: readonly { tasks?: T[] }[], id: string): T | undefined {
  for (const owner of owners) {
    const task = taskIn(owner.tasks, id);
    if (task) return task;
  }
  return undefined;
}
