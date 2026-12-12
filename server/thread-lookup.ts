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

type Owner = Thread & { tasks?: readonly Thread[] };
type Hit = { owner: Owner; at: number };
const ownerIndexes = new WeakMap<readonly Owner[], { length: number; hits: Map<string, Hit> }>();

function owns(owner: Owner, id: string) {
  return owner.threadId === id || taskIn(owner.tasks, id) !== undefined;
}

// Keep the first match in store order, including a selected conversation
// that predates task lists. Never retain a miss across a create or restore.
export function ownerOf<T extends Owner>(owners: readonly T[], id: string): T | undefined {
  let index = ownerIndexes.get(owners);
  if (!index || index.length !== owners.length) {
    index = { length: owners.length, hits: new Map() };
    ownerIndexes.set(owners, index);
  }
  const hit = index.hits.get(id);
  if (hit && owners[hit.at] === hit.owner && owns(hit.owner, id)) return owners[hit.at];
  index.hits.delete(id);
  const at = owners.findIndex(owner => owns(owner, id));
  if (at < 0) return undefined;
  const owner = owners[at]!;
  if (index.hits.size >= 50_000) index.hits.clear();
  index.hits.set(id, { owner, at });
  return owner;
}
