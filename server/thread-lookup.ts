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

type ActivityOwner = Thread & { id: string; tasks?: readonly (Thread & { updatedAt?: number; snoozedUntil?: number; closedBy?: unknown })[] };
type Directory = { bots: readonly ActivityOwner[]; groups: readonly ActivityOwner[] };
type ActivityHit = { list: keyof Directory; at: number; owner: ActivityOwner };
type ActivityIndex = Directory & { botCount: number; groupCount: number; hits: Map<string, ActivityHit[]> };
const activityIndexes = new WeakMap<Directory, ActivityIndex>();

export function forgetOwners(store: Directory) {
  ownerIndexes.delete(store.bots);
  ownerIndexes.delete(store.groups);
  activityIndexes.delete(store);
}

// Activity belongs to every matching task, even across a bot and a room.
// Validate all hits before updating any, so a stale hit cannot wake a room twice.
export function advanceActivity(store: Directory, id: string, stamp: number, wake: (id: string) => void) {
  const { bots, groups } = store;
  let index = activityIndexes.get(store);
  if (!index || index.bots !== bots || index.groups !== groups ||
      index.botCount !== bots.length || index.groupCount !== groups.length) {
    index = { bots, groups, botCount: bots.length, groupCount: groups.length, hits: new Map() };
    activityIndexes.set(store, index);
  }
  let hits = index.hits.get(id);
  if (!hits || !hits.every(({ list, at, owner }) => store[list][at] === owner && taskIn(owner.tasks, id))) {
    hits = [];
    for (const list of ["bots", "groups"] as const) {
      for (const [at, owner] of store[list].entries()) {
        if (taskIn(owner.tasks, id)) hits.push({ list, at, owner });
      }
    }
    index.hits.delete(id);
    if (!hits.length) return;
    if (index.hits.size >= 50_000) index.hits.clear();
    index.hits.set(id, hits);
  }
  for (const { list, owner } of hits) {
    const task = taskIn(owner.tasks, id)!;
    const next = Math.max(task.updatedAt ?? 0, stamp);
    if (task.updatedAt !== next) task.updatedAt = next;
    // A room thread's next message wakes an until-activity snooze, and
    // reopens the thread if someone closed it once finished (Refs #5722).
    if (list === "groups" && (task.snoozedUntil === 0 || task.closedBy !== undefined)) {
      if (task.snoozedUntil === 0) delete task.snoozedUntil;
      delete task.closedBy;
      wake(owner.id);
    }
  }
}
